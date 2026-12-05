export const RELEASE_CATALOG_NAME = 'ori_finished_videos.json';
export const MAX_RELEASE_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_RELEASE_CATALOG_BYTES = 2 * 1024 * 1024;

export type ReleaseFile = {
  key: string;
  kind: 'final' | 'scene' | 'source' | 'review' | 'record';
  label: string;
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
};
export type ReleaseScene = {
  id: string;
  label: string;
  start: number;
  end: number;
  status: 'ready' | 'accepted' | 'needs_revision';
  note: string;
  fileKey?: string;
};
export type ReleaseEpisode = {
  id: string;
  number: number;
  title: string;
  completedAt: string;
  durationSeconds: number;
  status: 'ready' | 'review_pending' | 'needs_revision';
  summary: string;
  caption: string;
  hashtags: string[];
  review: { status: 'complete' | 'pending'; summary: string; scope: string; url?: string };
  files: ReleaseFile[];
  scenes: ReleaseScene[];
  notes?: string[];
};
export type ReleaseCatalog = {
  format: 'orihani-releases';
  version: 1;
  updatedAt: string;
  episodes: ReleaseEpisode[];
};

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const MIME_TYPES = new Set(['video/mp4', 'text/plain', 'text/markdown', 'application/json', 'image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'application/zip']);
function fail(message: string): never { throw Error(`완성 영상 목록: ${message}`); }
function text(value: unknown, name: string, max = 2000, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(`${name}을 확인해주세요.`);
  return value;
}
function id(value: unknown, name: string): string {
  if (typeof value !== 'string' || !ID.test(value) || ['constructor', 'prototype', '__proto__'].includes(value)) fail(`${name}을 확인해주세요.`);
  return value;
}
function date(value: unknown, name: string): string {
  const result = text(value, name, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(result) || !Number.isFinite(Date.parse(result))) fail(`${name}을 확인해주세요.`);
  return result;
}
function optionalReviewUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const raw = text(value, '리뷰 링크', 1000);
  let url: URL;
  try { url = new URL(raw); } catch { return fail('리뷰 링크가 올바르지 않습니다.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !['chatgpt.com', 'drive.google.com', 'docs.google.com'].includes(url.hostname)) fail('지원하지 않는 리뷰 링크입니다.');
  return raw;
}
function file(value: any): ReleaseFile {
  if (!value || !['final', 'scene', 'source', 'review', 'record'].includes(value.kind)) fail('파일 종류를 확인해주세요.');
  if (typeof value.fileId !== 'string' || !/^[\w-]{20,200}$/.test(value.fileId)) fail('Drive 파일 연결을 확인해주세요.');
  const filename = text(value.filename, '파일 이름', 180);
  if (/[\\/:*?"<>|\r\n]/.test(filename) || /^\.+$/.test(filename)) fail('파일 이름에 사용할 수 없는 문자가 있습니다.');
  if (!MIME_TYPES.has(value.mimeType) || (['final', 'scene'].includes(value.kind) && value.mimeType !== 'video/mp4')) fail('파일 형식을 확인해주세요.');
  if (!Number.isSafeInteger(value.sizeBytes) || value.sizeBytes <= 0 || value.sizeBytes > MAX_RELEASE_FILE_BYTES) fail('파일 크기는 128MB 이하여야 합니다.');
  if (value.sha256 !== undefined && (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256))) fail('파일 원본 확인값을 확인해주세요.');
  return { key: id(value.key, '파일 구분'), kind: value.kind, label: text(value.label, '파일 설명', 200), fileId: value.fileId, filename, mimeType: value.mimeType, sizeBytes: value.sizeBytes, ...(value.sha256 === undefined ? {} : {sha256: value.sha256}) };
}

/** Parse external records without executing, repairing or regenerating their content. */
export function readReleaseCatalog(raw: string | unknown): ReleaseCatalog {
  let value: any = raw;
  if (typeof raw === 'string') {
    if (new TextEncoder().encode(raw).length > MAX_RELEASE_CATALOG_BYTES) fail('파일이 너무 큽니다.');
    try { value = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { fail('올바른 JSON 파일이 아닙니다.'); }
  }
  if (!value || value.format !== 'orihani-releases' || value.version !== 1 || !Array.isArray(value.episodes) || value.episodes.length > 500) fail('지원하지 않는 목록 형식입니다.');
  const seenIds = new Set<string>(), seenNumbers = new Set<number>();
  const episodes = value.episodes.map((entry: any): ReleaseEpisode => {
    if (!entry || !Number.isSafeInteger(entry.number) || entry.number < 1 || entry.number > 100000 || seenNumbers.has(entry.number)) fail('회차가 잘못되었거나 중복됐습니다.');
    const episodeId = id(entry.id, '회차 구분');
    if (seenIds.has(episodeId)) fail('회차 구분이 중복됐습니다.');
    seenIds.add(episodeId); seenNumbers.add(entry.number);
    const title = text(entry.title, '작품명', 180);
    if (/\r|\n/.test(title) || /^\s*(?:제목\s*:|\d+\s*화)/.test(title)) fail('작품명에는 회차나 항목명을 중복해서 넣지 마세요.');
    if (!Number.isFinite(entry.durationSeconds) || entry.durationSeconds <= 0 || entry.durationSeconds > 600) fail('영상 길이를 확인해주세요.');
    if (!['ready', 'review_pending', 'needs_revision'].includes(entry.status)) fail('제작 상태를 확인해주세요.');
    if (!Array.isArray(entry.hashtags) || entry.hashtags.length !== 5 || entry.hashtags.some((tag: unknown) => typeof tag !== 'string' || !/^#[^\s#]{1,99}$/u.test(tag)) || new Set(entry.hashtags).size !== 5) fail('서로 다른 해시태그 5개가 필요합니다.');
    if (!Array.isArray(entry.files) || entry.files.length > 100) fail('파일 목록을 확인해주세요.');
    const files: ReleaseFile[] = entry.files.map(file), fileKeys = new Set(files.map(f => f.key));
    if (fileKeys.size !== files.length) fail('파일 구분이 중복됐습니다.');
    const finals = files.filter(f => f.kind === 'final');
    if (finals.length > 1 || (entry.status !== 'needs_revision' && finals.length !== 1)) fail('이 회차의 최신 완성 영상 한 개를 연결해주세요.');
    if (!entry.review || !['complete', 'pending'].includes(entry.review.status)) fail('리뷰 상태를 확인해주세요.');
    const review = { status: entry.review.status, summary: text(entry.review.summary, '리뷰 요약', 5000, true), scope: text(entry.review.scope, '리뷰 확인 범위', 5000, true), ...(entry.review.url === undefined ? {} : {url: optionalReviewUrl(entry.review.url)}) };
    if (!Array.isArray(entry.scenes) || entry.scenes.length > 30) fail('장면 목록을 확인해주세요.');
    const sceneIds = new Set<string>();
    const scenes: ReleaseScene[] = entry.scenes.map((scene: any) => {
      const sceneId = id(scene?.id, '장면 구분');
      if (sceneIds.has(sceneId) || !Number.isFinite(scene.start) || !Number.isFinite(scene.end) || scene.start < 0 || scene.end <= scene.start || scene.end > entry.durationSeconds || !['ready', 'accepted', 'needs_revision'].includes(scene.status)) fail('장면 시간과 상태를 확인해주세요.');
      sceneIds.add(sceneId);
      if (scene.fileKey !== undefined && (!fileKeys.has(scene.fileKey) || files.find(f => f.key === scene.fileKey)?.mimeType !== 'video/mp4')) fail('장면의 영상 파일 연결을 확인해주세요.');
      return { id: sceneId, label: text(scene.label, '장면 설명', 300), start: scene.start, end: scene.end, status: scene.status, note: text(scene.note, '장면 기록', 3000, true), ...(scene.fileKey === undefined ? {} : {fileKey: scene.fileKey}) };
    });
    let notes: string[] | undefined;
    if (entry.notes !== undefined) {
      if (!Array.isArray(entry.notes) || entry.notes.length > 30) fail('추가 기록을 확인해주세요.');
      notes = entry.notes.map((note: unknown) => text(note, '추가 기록', 3000));
    }
    return { id: episodeId, number: entry.number, title, completedAt: date(entry.completedAt, '완성 시각'), durationSeconds: entry.durationSeconds, status: entry.status, summary: text(entry.summary, '줄거리', 5000), caption: text(entry.caption, '게시 문구', 5000), hashtags: [...entry.hashtags], review, files, scenes, ...(notes === undefined ? {} : {notes}) };
  });
  return {format: 'orihani-releases', version: 1, updatedAt: date(value.updatedAt, '목록 갱신 시각'), episodes};
}

export function releaseTitle(episode: Pick<ReleaseEpisode, 'number' | 'title'>): string { return `${episode.number}화 ${episode.title}`; }
export function releaseCopy(episode: Pick<ReleaseEpisode, 'number' | 'title' | 'caption' | 'hashtags'>): string {
  return `${releaseTitle(episode)}\n\n${episode.caption}\n\n${episode.hashtags.join(' ')}`;
}
