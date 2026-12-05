import type { Router } from 'express';
import { createHash } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_RELEASE_CATALOG_BYTES, MAX_RELEASE_FILE_BYTES, RELEASE_CATALOG_NAME, readReleaseCatalog, type ReleaseCatalog, type ReleaseFile } from '../../src/releases/model';
import { WEEKLY_FOLDER } from './weekly';

// This destination is the existing production folder. Neither request parameters nor
// catalog URLs can expand its scope or send the server credential to another host.
export const RELEASE_FOLDER = WEEKLY_FOLDER;
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
export class ReleaseError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}
type ReaderOptions = { key: () => string | undefined; fetch?: typeof fetch; now?: () => number };
type Download = { path: string; file: ReleaseFile; dispose: () => Promise<void> };
function driveError(status: number): ReleaseError {
  if (status === 401 || status === 403) return new ReleaseError('Drive 파일을 읽을 권한이 없습니다. 연결 상태와 해당 파일의 기존 공유 권한을 확인해주세요.');
  if (status === 404) return new ReleaseError('연결된 완성 영상 파일을 찾지 못했습니다. 목록을 새로고침해주세요.', 404);
  if (status === 429) return new ReleaseError('Drive가 잠시 요청을 제한했습니다. 잠시 후 다시 시도해주세요.', 429);
  return new ReleaseError(`Drive에서 파일을 읽지 못했습니다(${status}).`);
}
async function boundedText(response: Response, limit: number): Promise<string> {
  if (!response.ok) throw driveError(response.status);
  if (Number(response.headers.get('content-length')) > limit) throw new ReleaseError('완성 영상 목록 파일이 너무 큽니다.');
  const reader = response.body?.getReader();
  if (!reader) throw new ReleaseError('Drive에서 빈 파일이 반환됐습니다.');
  let length = 0; const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      length += value.byteLength; if (length > limit) throw new ReleaseError('완성 영상 목록 파일이 너무 큽니다.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
}
function driveUrl(fileId: string, params: Record<string, string>) {
  const url = new URL(`${DRIVE}/${fileId}`); url.search = new URLSearchParams(params).toString(); return url;
}

export function createReleaseReader(options: ReaderOptions) {
  const request = options.fetch || fetch, now = options.now || Date.now;
  let cached: ReleaseCatalog | undefined, checkedAt = 0, pending: Promise<ReleaseCatalog> | undefined;
  const headers = () => {
    const key = options.key(); if (!key) throw new ReleaseError('서버의 Drive 연결 키 설정이 필요합니다.');
    return {'x-goog-api-key': key};
  };
  const load = async (): Promise<ReleaseCatalog> => {
    const init = {headers: headers(), signal: AbortSignal.timeout(30000), redirect: 'error' as const};
    const url = new URL(DRIVE);
    url.search = new URLSearchParams({q: `'${RELEASE_FOLDER}' in parents and name = '${RELEASE_CATALOG_NAME}' and trashed = false`, pageSize: '100', fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType)'}).toString();
    const list = JSON.parse(await boundedText(await request(url, init), 100000));
    if (!Array.isArray(list.files) || list.incompleteSearch || list.nextPageToken) throw new ReleaseError('완성 영상 목록을 모두 확인하지 못했습니다. 다시 시도해주세요.');
    if (!list.files.length) throw new ReleaseError('완성 영상 목록이 아직 등록되지 않았습니다.', 404);
    if (list.files.length !== 1) throw new ReleaseError('완성 영상 목록 파일이 중복됐습니다. 최신 목록 하나로 정리해주세요.');
    const source = list.files[0];
    if (source.name !== RELEASE_CATALOG_NAME || typeof source.id !== 'string' || !/^[\w-]{20,200}$/.test(source.id) || !['application/json', 'text/plain', 'application/octet-stream'].includes(source.mimeType)) throw new ReleaseError('완성 영상 목록 파일 형식을 확인해주세요.');
    return readReleaseCatalog(await boundedText(await request(driveUrl(source.id, {alt: 'media'}), init), MAX_RELEASE_CATALOG_BYTES));
  };
  const catalog = async (refresh = false): Promise<ReleaseCatalog> => {
    if (cached && now() - checkedAt < (refresh ? 5000 : 60000)) return cached;
    if (!pending) pending = load().then(value => {cached = value; checkedAt = now(); return value;}).catch(error => {
      // Once a refresh finds a broken latest catalog, subsequent callers must
      // see that failure rather than receiving the previous cached edition.
      cached = undefined; checkedAt = 0; throw error;
    }).finally(() => {pending = undefined;});
    return pending;
  };
  const download = async (episodeId: string, fileKey: string, revision: string, signal?: AbortSignal): Promise<Download> => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(episodeId) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(fileKey) || typeof revision !== 'string' || revision.length > 40) throw new ReleaseError('영상의 회차·파일·버전을 확인해주세요.', 400);
    const current = await catalog();
    if (current.updatedAt !== revision) throw new ReleaseError('완성 영상 목록이 갱신됐습니다. 새로고침 후 다시 선택해주세요.', 409);
    const selected = current.episodes.find(episode => episode.id === episodeId)?.files.find(file => file.key === fileKey);
    if (!selected) throw new ReleaseError('이 회차에 등록되지 않은 파일입니다.', 404);
    const init = {headers: headers(), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000), redirect: 'error' as const};
    init.signal.throwIfAborted();
    // Public files.get metadata may omit parents even for files in this folder.
    // As in weeklyImages, prove membership through the fixed-folder list query;
    // never weaken the boundary to accept an arbitrary manifest file ID.
    const files = new Map<string, {id: string; mimeType: string; size: string; trashed?: boolean; parents?: unknown}>();
    let pageToken: string | undefined;
    const seenPages = new Set<string>();
    for (let page = 0; page < 10; page++) {
      const url = new URL(DRIVE);
      url.search = new URLSearchParams({q: `'${RELEASE_FOLDER}' in parents and trashed = false`, pageSize: '1000',
        fields: 'nextPageToken,incompleteSearch,files(id,mimeType,size,trashed)', ...(pageToken ? {pageToken} : {})}).toString();
      const listing = JSON.parse(await boundedText(await request(url, init), 2500000));
      if (!Array.isArray(listing.files) || listing.incompleteSearch) throw new ReleaseError('Drive 영상 파일 목록이 완전하지 않습니다. 다시 시도해주세요.');
      for (const file of listing.files) {
        if (typeof file?.id !== 'string' || files.has(file.id)) throw new ReleaseError('Drive 영상 파일 목록을 확인하지 못했습니다.');
        files.set(file.id, file);
      }
      pageToken = listing.nextPageToken;
      if (!pageToken) break;
      if (typeof pageToken !== 'string' || seenPages.has(pageToken) || page === 9) throw new ReleaseError('Drive 영상 파일 목록이 너무 길어 확인하지 못했습니다.');
      seenPages.add(pageToken);
    }
    const metadata = files.get(selected.fileId);
    if (!metadata || metadata.trashed || (metadata.parents !== undefined && (!Array.isArray(metadata.parents) || !metadata.parents.includes(RELEASE_FOLDER)))) throw new ReleaseError('파일이 지정된 제작 폴더에 없습니다. 파일 연결을 확인해주세요.');
    if (metadata.mimeType !== selected.mimeType || !/^\d+$/.test(String(metadata.size)) || Number(metadata.size) !== selected.sizeBytes || Number(metadata.size) > MAX_RELEASE_FILE_BYTES) throw new ReleaseError('파일 형식이나 크기가 제작 기록과 다릅니다. 최신 파일 연결을 확인해주세요.');
    const response = await request(driveUrl(selected.fileId, {alt: 'media'}), init);
    if (!response.ok) throw driveError(response.status);
    const declaredLength = response.headers.get('content-length');
    if (declaredLength !== null && Number(declaredLength) !== selected.sizeBytes) { await response.body?.cancel(); throw new ReleaseError('다운로드 파일 크기가 제작 기록과 다릅니다.'); }
    const mime = response.headers.get('content-type')?.split(';')[0].trim();
    if (mime && mime !== selected.mimeType && mime !== 'application/octet-stream') { await response.body?.cancel(); throw new ReleaseError('다운로드 응답이 요청한 파일 형식이 아닙니다.'); }
    const reader = response.body?.getReader();
    if (!reader) throw new ReleaseError('다운로드할 파일 내용이 없습니다.');
    let dir: string | undefined;
    const dispose = async () => { if (dir) await rm(dir, {recursive: true, force: true}); };
    let handle;
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), 'ori-release-'));
      const target = path.join(dir, 'asset');
      handle = await open(target, 'wx');
      const hash = createHash('sha256'); let size = 0;
      for (;;) {
        init.signal.throwIfAborted();
        const {done, value} = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > selected.sizeBytes || size > MAX_RELEASE_FILE_BYTES) throw new ReleaseError('다운로드 파일이 허용 크기를 넘었습니다.');
        hash.update(value);
        let offset = 0;
        while (offset < value.length) { const {bytesWritten} = await handle.write(value, offset, value.length - offset); if (!bytesWritten) throw new ReleaseError('다운로드 임시 파일을 저장하지 못했습니다.'); offset += bytesWritten; }
      }
      if (size !== selected.sizeBytes) throw new ReleaseError('영상 다운로드가 끝까지 완료되지 않았습니다. 다시 시도해주세요.');
      if (selected.sha256 && hash.digest('hex') !== selected.sha256) throw new ReleaseError('파일 내용이 확인된 원본과 다릅니다. 최신 제작 기록을 확인해주세요.');
      await handle.close(); handle = undefined;
      return {path: target, file: selected, dispose};
    } catch (error) {
      await handle?.close().catch(() => {}); await dispose(); throw error;
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  };
  return {catalog, download};
}

export const releases = createReleaseReader({key: () => process.env.WEEKLY_DRIVE_API_KEY || process.env.GEMINI_API_KEY});

/** Install after the editor's authentication and before its POST-only guard. */
export function installReleaseRoutes(router: Router, source = releases) {
  let downloads = 0;
  router.get('/releases', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.json(await source.catalog(req.query.refresh === '1')); }
    catch (error) { res.status(error instanceof ReleaseError ? error.status : 502).json({error: error instanceof Error && error.name !== 'TimeoutError' ? error.message : '완성 영상 목록 확인이 지연되고 있습니다. 다시 시도해주세요.'}); }
  });
  router.get('/releases/:episodeId/files/:fileKey', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (typeof req.query.revision !== 'string') { res.status(400).json({error: '목록 버전을 확인해주세요.'}); return; }
    if (downloads >= 2) { res.set('Retry-After', '5').status(429).json({error: '다른 영상을 내려받는 중입니다. 잠시 후 다시 눌러주세요.'}); return; }
    downloads++;
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 240000);
    const cancel = () => { if (!res.writableFinished) abort.abort(); };
    res.once('close', cancel);
    let asset: Download | undefined;
    try {
      asset = await source.download(req.params.episodeId, req.params.fileKey, req.query.revision, abort.signal);
      abort.signal.throwIfAborted();
      const encoded = encodeURIComponent(asset.file.filename).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
      res.set('Content-Type', asset.file.mimeType);
      res.set('Content-Disposition', `attachment; filename="orihani-download${path.extname(asset.file.filename).replace(/[^a-zA-Z0-9.]/g, '')}"; filename*=UTF-8''${encoded}`);
      res.set('X-Content-Type-Options', 'nosniff');
      // Chunked transfer avoids Cloud Run's non-streaming 32MiB response ceiling.
      res.removeHeader('Content-Length');
      await pipeline(createReadStream(asset.path), res, {signal: abort.signal});
    } catch (error) {
      if (!res.headersSent && !res.destroyed) res.status(error instanceof ReleaseError ? error.status : 502).json({error: error instanceof Error && !['TimeoutError', 'AbortError'].includes(error.name) ? error.message : '영상 다운로드가 지연되거나 중단됐습니다. 다시 눌러주세요.'});
    } finally {
      clearTimeout(timer); res.off('close', cancel); downloads--;
      await asset?.dispose().catch(() => {});
    }
  });
}
