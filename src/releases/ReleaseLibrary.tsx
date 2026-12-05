import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Copy, Download, Film, LoaderCircle, Play, RefreshCw, Share2 } from 'lucide-react';
import { authFetch } from '../authFetch';
import { downloadFile, shareFile } from '../workflow/share';
import { readReleaseCatalog, releaseCopy, releaseTitle, type ReleaseCatalog, type ReleaseEpisode, type ReleaseFile } from './model';
import './releases.css';

const MAX_FILE_BYTES = 128 * 1024 * 1024;
type LoadedAsset = { key: string; blob: Blob; url: string };
const statusLabels = { ready: '완성본 준비됨', review_pending: '리뷰 대기', needs_revision: '수정 필요' };
const sceneLabels = { ready: '준비됨', accepted: '채택본', needs_revision: '수정 필요' };
const fileSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (date: string) => new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', timeZone: 'Asia/Seoul' }).format(new Date(date));
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120);

async function responseError(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({}));
  return new Error(typeof body.error === 'string' ? body.error : `${fallback} (${response.status})`);
}

// Keep a bounded copy in memory only for the currently selected file. Nothing is
// generated, transcoded or persisted to another account's browser workspace.
async function readMedia(response: Response, expected: ReleaseFile, signal: AbortSignal) {
  if (Number(response.headers.get('content-length')) > MAX_FILE_BYTES) throw Error('파일이 너무 큽니다. 제작 기록의 원본 파일을 확인해주세요.');
  if (response.headers.get('content-type')?.split(';')[0].trim() !== expected.mimeType) throw Error('요청한 영상과 파일 형식이 다릅니다. 목록을 새로고침해주세요.');
  const reader = response.body?.getReader();
  if (!reader) throw Error('파일 내용을 받지 못했습니다. 다시 눌러주세요.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_FILE_BYTES || size > expected.sizeBytes) throw Error('파일 크기가 제작 기록과 다릅니다. 목록을 새로고침해주세요.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (size !== expected.sizeBytes) throw Error('파일 전송이 끝나지 않았습니다. 다시 눌러주세요.');
  return new Blob(chunks as BlobPart[], { type: expected.mimeType });
}

export function ReleaseLibrary({ disabled = false }: { disabled?: boolean }) {
  const [catalog, setCatalog] = useState<ReleaseCatalog>();
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [asset, setAsset] = useState<LoadedAsset>();
  const [assetBusy, setAssetBusy] = useState(false);
  const [assetError, setAssetError] = useState('');
  const [message, setMessage] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const catalogRequest = useRef(0), mediaRequest = useRef(0);
  const catalogAbort = useRef<AbortController | undefined>(undefined), mediaAbort = useRef<AbortController | undefined>(undefined);
  const assetRef = useRef<LoadedAsset | undefined>(undefined);
  const copyField = useRef<HTMLTextAreaElement>(null);
  const playerRegion = useRef<HTMLDivElement>(null);
  const chosen = catalog?.episodes.find(episode => episode.id === selectedId);
  const finalFile = chosen?.files.find(file => file.kind === 'final');
  const activeFile = chosen?.files.find(file => file.key === asset?.key);
  const post = chosen ? releaseCopy(chosen) : '';

  function clearAsset() {
    mediaRequest.current++;
    mediaAbort.current?.abort();
    if (assetRef.current) URL.revokeObjectURL(assetRef.current.url);
    assetRef.current = undefined;
    setAsset(undefined); setAssetBusy(false); setAssetError(''); setMessage('');
  }

  async function refresh(force = false) {
    const request = ++catalogRequest.current;
    catalogAbort.current?.abort();
    const controller = new AbortController(); catalogAbort.current = controller;
    clearAsset(); setCatalog(undefined); setLoading(true); setCatalogError(''); setCopyMessage('');
    try {
      const response = await authFetch('/api/editor/releases' + (force ? '?refresh=1' : ''), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
      });
      if (!response.ok) throw await responseError(response, '완성 영상 목록을 불러오지 못했습니다.');
      const next = readReleaseCatalog(await response.json());
      if (request !== catalogRequest.current || controller.signal.aborted) return;
      next.episodes.sort((a, b) => b.number - a.number);
      setCatalog(next);
      setSelectedId(current => next.episodes.some(episode => episode.id === current) ? current : next.episodes[0]?.id || '');
    } catch (error) {
      if (request === catalogRequest.current && !controller.signal.aborted) setCatalogError(error instanceof Error && error.name !== 'TimeoutError' ? error.message : '목록 확인이 지연되고 있습니다. 다시 확인해주세요.');
    } finally { if (request === catalogRequest.current) setLoading(false); }
  }

  useEffect(() => {
    void refresh();
    return () => {
      catalogRequest.current++; mediaRequest.current++;
      catalogAbort.current?.abort(); mediaAbort.current?.abort();
      if (assetRef.current) URL.revokeObjectURL(assetRef.current.url);
      assetRef.current = undefined;
    };
  }, []);

  function selectEpisode(episode: ReleaseEpisode) {
    if (episode.id === selectedId) return;
    clearAsset(); setSelectedId(episode.id); setCopyMessage('');
  }

  async function loadAsset(file: ReleaseFile): Promise<LoadedAsset | undefined> {
    if (!chosen || !catalog || disabled || assetBusy || sharing) return;
    if (assetRef.current?.key === file.key) return assetRef.current;
    clearAsset();
    const request = mediaRequest.current;
    const controller = new AbortController(); mediaAbort.current = controller;
    setAssetBusy(true); setMessage(`${file.label}을 불러오고 있습니다…`);
    try {
      const response = await authFetch(`/api/editor/releases/${encodeURIComponent(chosen.id)}/files/${encodeURIComponent(file.key)}?revision=${encodeURIComponent(catalog.updatedAt)}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]),
      });
      if (!response.ok) throw await responseError(response, '파일을 불러오지 못했습니다.');
      const blob = await readMedia(response, file, controller.signal);
      if (request !== mediaRequest.current || controller.signal.aborted) return;
      const next = { key: file.key, blob, url: URL.createObjectURL(blob) };
      assetRef.current = next; setAsset(next); setMessage('');
      return next;
    } catch (error) {
      if (request === mediaRequest.current && !controller.signal.aborted) {
        setMessage(''); setAssetError(error instanceof Error && error.name !== 'TimeoutError' ? error.message : '파일을 불러오는 데 시간이 걸리고 있습니다. 다시 눌러주세요.');
      }
    } finally { if (request === mediaRequest.current) setAssetBusy(false); }
  }

  function fileName(file: ReleaseFile) {
    return chosen && file.kind === 'final' ? safeName(releaseTitle(chosen)) + '.mp4' : safeName(file.filename);
  }
  async function preview(file: ReleaseFile, scroll = false) {
    const loaded = await loadAsset(file);
    if (loaded && scroll) playerRegion.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function download(file: ReleaseFile) {
    const loaded = await loadAsset(file);
    if (!loaded) return;
    downloadFile(new File([loaded.blob], fileName(file), { type: file.mimeType }));
    setMessage('다운로드를 시작했습니다. 휴대폰의 다운로드 목록에서 확인하세요.');
  }
  async function shareFinal() {
    if (!finalFile || !chosen || disabled || sharing || assetBusy) return;
    if (assetRef.current?.key !== finalFile.key) {
      const loaded = await loadAsset(finalFile);
      if (loaded) setMessage('영상이 준비됐습니다. ‘공유·저장’을 한 번 더 누르세요. 공유를 지원하지 않으면 다운로드합니다.');
      return;
    }
    setSharing(true); setAssetError('');
    try {
      // Called directly by the second user tap, preserving Web Share activation.
      await shareFile(new File([assetRef.current.blob], fileName(finalFile), { type: finalFile.mimeType }));
    } catch (error) { setAssetError(error instanceof Error ? error.message : '공유를 시작하지 못했습니다. MP4 다운로드를 이용해주세요.'); }
    finally { setSharing(false); }
  }
  async function copyPost() {
    if (!post || disabled) return;
    try { await navigator.clipboard.writeText(post); setCopyMessage('회차명·게시 문구·해시태그 5개를 복사했습니다.'); }
    catch {
      copyField.current?.focus(); copyField.current?.select();
      setCopyMessage('자동 복사가 되지 않아 글을 선택했습니다. 선택한 글을 복사해주세요.');
    }
  }

  const fileBusy = disabled || assetBusy || sharing;
  return <section className="ori-releases" aria-label="완성 영상 보관함">
    <div className="ori-release-shell">
      <div className="ori-release-heading">
        <div><p>하찮은 오리 일상</p><h2>완성 영상</h2><span>영상 확인부터 저장, 게시 문구 복사까지.</span></div>
        <button type="button" className="ori-release-refresh" disabled={disabled || loading || assetBusy || sharing} onClick={() => void refresh(true)} aria-label="완성 영상 목록 새로고침"><RefreshCw size={19} className={loading ? 'animate-spin' : ''} aria-hidden="true"/><span>새로고침</span></button>
      </div>
      {loading && <div className="ori-release-empty" role="status"><LoaderCircle size={26} className="animate-spin" aria-hidden="true"/><p>완성 영상 목록을 불러오고 있습니다.</p></div>}
      {catalogError && <div className="ori-release-error" role="alert"><p>{catalogError}</p><button type="button" disabled={disabled || loading} onClick={() => void refresh(true)}>다시 확인</button></div>}
      {catalog && !catalog.episodes.length && <div className="ori-release-empty"><Film size={32} aria-hidden="true"/><h3>등록된 완성 영상이 없습니다.</h3><p>제작 후 저장한 회차가 이곳에 표시됩니다.</p></div>}
      {catalog && chosen && <>
        <nav className="ori-release-picker" aria-label="완성 영상 회차">
          {catalog.episodes.map(episode => <button type="button" key={episode.id} aria-current={episode.id === chosen.id ? 'true' : undefined} disabled={disabled || sharing} onClick={() => selectEpisode(episode)}>
            <span className="ori-release-episode-number">{episode.number}화</span><span className="ori-release-episode-name">{episode.title}</span><ChevronRight size={16} aria-hidden="true"/>
          </button>)}
        </nav>
        <article className="ori-release-detail" key={chosen.id}>
          <header className="ori-release-title"><div className="ori-release-meta"><span className={'ori-release-badge ' + chosen.status}>{statusLabels[chosen.status]}</span><span>{chosen.durationSeconds}초 · {dateLabel(chosen.completedAt)}</span></div><h3>{releaseTitle(chosen)}</h3><p>{chosen.summary}</p></header>
          <div className="ori-release-primary">
            <div ref={playerRegion} className="ori-release-player">
              {asset && activeFile?.mimeType === 'video/mp4' ? <>
                <video key={asset.url} controls playsInline preload="metadata" src={asset.url} aria-label={`${releaseTitle(chosen)} ${activeFile.label}`} onError={() => setAssetError('이 브라우저에서 영상을 재생하지 못했습니다. MP4를 다운로드해 확인해주세요.')} />
                <div className="ori-release-playing"><span>{activeFile.kind === 'final' ? '자막 포함 완성본' : activeFile.label}</span>{activeFile.kind !== 'final' && finalFile && <button type="button" disabled={fileBusy} onClick={() => void preview(finalFile)}>완성본 보기</button>}</div>
              </> : <div className="ori-release-preview-placeholder">
                <div className="ori-release-film-mark"><Film size={42} strokeWidth={1.4} aria-hidden="true"/></div><p>{chosen.number}화</p><strong>{chosen.title}</strong>
                {finalFile ? <button type="button" disabled={fileBusy} onClick={() => void preview(finalFile)}>{assetBusy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true"/> : <Play size={19} aria-hidden="true"/>}{assetBusy ? '불러오는 중…' : '영상 미리보기'}</button> : <span>아직 최종 영상이 등록되지 않았습니다.</span>}
              </div>}
            </div>
            <div className="ori-release-publish">
              <div className="ori-release-save">
                <h4>영상 저장</h4>
                {finalFile ? <>
                  <p>자막 포함 MP4 · {fileSize(finalFile.sizeBytes)}</p>
                  <button type="button" className="ori-release-button primary" disabled={fileBusy} onClick={() => void download(finalFile)}>{assetBusy ? <LoaderCircle size={19} className="animate-spin" aria-hidden="true"/> : <Download size={19} aria-hidden="true"/>}MP4 다운로드</button>
                  <button type="button" className="ori-release-button" disabled={fileBusy} onClick={() => void shareFinal()}><Share2 size={18} aria-hidden="true"/>{asset?.key === finalFile.key ? '공유·저장' : '공유할 영상 준비'}</button>
                </> : <p>제작 상세에서 준비된 장면을 확인할 수 있습니다.</p>}
                {message && <p className="ori-release-notice" role="status" aria-live="polite">{message}</p>}
                {assetError && <div className="ori-release-error" role="alert"><p>{assetError}</p>{finalFile && <button type="button" disabled={fileBusy} onClick={() => void preview(finalFile)}>영상 다시 불러오기</button>}</div>}
              </div>
              <div className="ori-release-copy">
                <div><h4>릴스 게시 문구</h4><button type="button" className="ori-release-copy-button" disabled={disabled} onClick={() => void copyPost()}>{copyMessage.startsWith('회차명') ? <Check size={18} aria-hidden="true"/> : <Copy size={18} aria-hidden="true"/>}전체 복사</button></div>
                <textarea ref={copyField} aria-label={`${chosen.number}화 릴스 게시 문구와 해시태그`} readOnly rows={8} value={post}/>
                {copyMessage && <p className="ori-release-notice" role="status" aria-live="polite">{copyMessage}</p>}
              </div>
            </div>
          </div>
          <details className="ori-release-production">
            <summary><span>장면별 영상·리뷰·제작 기록</span><span>상세 보기</span></summary>
            <section className="ori-release-review" aria-label="리뷰 결과"><h4>{chosen.review.status === 'complete' ? '리뷰 완료' : '리뷰 대기'}</h4><p>{chosen.review.summary}</p><p className="ori-release-scope">확인 범위: {chosen.review.scope}</p>{chosen.review.url && <a href={chosen.review.url} target="_blank" rel="noopener noreferrer">리뷰 기록 열기 ↗</a>}</section>
            {!!chosen.scenes.length && <div className="ori-release-scenes">{chosen.scenes.map(scene => {
              const file = chosen.files.find(item => item.key === scene.fileKey);
              return <section key={scene.id} className="ori-release-scene"><div className="ori-release-scene-heading"><h4>{scene.id} · {scene.label}</h4><span className={scene.status === 'needs_revision' ? 'needs_revision' : ''}>{sceneLabels[scene.status]}</span></div><p className="ori-release-time">본편 {scene.start}–{scene.end}초</p><p>{scene.note}</p>{file && <div className="ori-release-file-actions">{file.mimeType === 'video/mp4' && <button type="button" disabled={fileBusy} onClick={() => void preview(file, true)}><Play size={16} aria-hidden="true"/>장면 보기</button>}<button type="button" disabled={fileBusy} onClick={() => void download(file)}><Download size={16} aria-hidden="true"/>이 장면 다운로드</button></div>}</section>;
            })}</div>}
            {!!chosen.notes?.length && <ul className="ori-release-notes">{chosen.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
            {chosen.files.some(file => file.kind !== 'final' && !chosen.scenes.some(scene => scene.fileKey === file.key)) && <section className="ori-release-other-files"><h4>이전 영상·참고 파일</h4>{chosen.files.filter(file => file.kind !== 'final' && !chosen.scenes.some(scene => scene.fileKey === file.key)).map(file => <div key={file.key}><span>{file.label}<small>{fileSize(file.sizeBytes)}</small></span><div>{file.mimeType === 'video/mp4' && <button type="button" disabled={fileBusy} onClick={() => void preview(file, true)}>보기</button>}<button type="button" disabled={fileBusy} onClick={() => void download(file)}>다운로드</button></div></div>)}</section>}
          </details>
        </article>
        <p className="ori-release-updated">목록 갱신 {dateLabel(catalog.updatedAt)} · 게시 전 영상과 문구를 확인해주세요.</p>
      </>}
    </div>
  </section>;
}
