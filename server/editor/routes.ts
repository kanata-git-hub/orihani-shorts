import express from 'express';
import multer from 'multer';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { authenticatedApi, verifyAppUser, verifyApprovedUser } from '../../serverSecurity';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { render } from './render';
import { downloadVideo } from './download';
import { MAX_MEDIA_FILE_BYTES, MAX_MEDIA_REQUEST_BYTES, MEDIA_UPLOAD_LIMIT_LABEL } from '../../src/editor/mediaLimits';
import { validateMediaPayloadSizes } from '../../src/editor/media';
import { generateClinicOverlays } from './clinicCaptions';
import { generateKoreanCaptions } from './koreanCaptions';
import { validatePlan, cleanPlanText } from '../../src/editor/model';
import { transcribe } from './transcribe';
import { spokenNumbers } from '../../src/editor/speech';
import { latestWeekly } from '../workflow/weekly';
import { latestWeeklyImages } from '../workflow/weeklyImages';
import { comics } from '../workflow/comics';
import { installReleaseRoutes } from '../workflow/releases';

export function wav(pcm: Buffer) {
  if (!pcm.length || pcm.length % 2 || pcm.length > 24000 * 2 * 60) throw Error('음성 응답의 길이가 올바르지 않습니다.');
  const h = Buffer.alloc(44); h.write('RIFF'); h.writeUInt32LE(pcm.length + 36, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
export function audioResponse(result: any): Buffer {
  // REST returns model output in steps; output_audio is an SDK convenience.
  const blocks = (Array.isArray(result?.steps) ? result.steps : [])
    .filter((step: any) => step.type === 'model_output')
    .flatMap((step: any) => Array.isArray(step.content) ? step.content : [])
    .filter((block: any) => block.type === 'audio');
  if (!blocks.length) {
    if (result?.output_audio) blocks.push(result.output_audio);
    else if (Array.isArray(result?.outputs)) blocks.push(...result.outputs.filter((block: any) => block.type === 'audio'));
  }
  if (!blocks.length || blocks.some((block: any) => typeof block.data !== 'string' || !block.data)) throw Error('음성 서비스에서 오디오가 반환되지 않았습니다.');
  if (blocks.some((block: any) => !/pcm|L16/i.test(block.mime_type || block.mimeType || 'audio/pcm'))) throw Error('지원하지 않는 음성 형식이 반환되었습니다.');
  return wav(Buffer.concat(blocks.map((block: any) => Buffer.from(block.data, 'base64'))));
}
export const editorRouter = express.Router();
const active = new Set<string>();
editorRouter.use(authenticatedApi(async token => {
  const project = process.env.EDITOR_FIREBASE_PROJECT_ID || 'gen-lang-client-0165298283';
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) throw Error('AUTH_REQUIRED');
  let user;
  if (project === 'gen-lang-client-0165298283') {
    // accounts:lookup checks the current account, including disabled/deleted status.
    user = await verifyAppUser(token);
  } else {
    const app = getApps().find(a => a.name === 'video-editor') || initializeApp({ projectId: project }, 'video-editor');
    let identity;
    try { identity = await getAuth(app).verifyIdToken(token, true); }
    catch (error) {
      const code = (error as { code?: string })?.code;
      if (['auth/argument-error', 'auth/invalid-id-token', 'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found'].includes(code || '')) throw Error('AUTH_REQUIRED');
      throw Error('AUTH_UNAVAILABLE');
    }
    if (!identity.email || identity.email_verified !== true) throw Error('AUTH_REQUIRED');
    user = await verifyApprovedUser({ uid: identity.uid, email: identity.email.toLowerCase().trim() }, token);
  }
  const allowed = process.env.EDITOR_ALLOWED_EMAILS?.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allowed?.length && !allowed.includes(user.email.toLowerCase())) throw Error('APPROVAL_REQUIRED');
  return user;
}));
installReleaseRoutes(editorRouter);
editorRouter.get('/weekly', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await latestWeekly(req.query.refresh === '1')); }
  catch (e) { res.status(502).json({error:e instanceof Error && e.name !== 'TimeoutError' ? e.message : '최신 대본 확인이 지연되고 있습니다. 잠시 후 다시 확인해주세요.'}); }
});
let imagesLoading = false;
editorRouter.get('/weekly/:number/images', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!/^\d+$/.test(req.params.number) || typeof req.query.revision !== 'string') { res.status(400).json({error:'제작안 회차와 버전을 확인해주세요.'}); return; }
  if (imagesLoading) { res.status(429).json({error:'다른 제작 이미지를 불러오는 중입니다. 잠시 후 다시 눌러주세요.'}); return; }
  imagesLoading = true;
  try { res.json(await latestWeeklyImages(Number(req.params.number), req.query.revision)); }
  catch (e) { res.status(502).json({error:e instanceof Error && e.name !== 'TimeoutError' ? e.message : 'Drive 이미지 확인이 지연되고 있습니다. 다시 시도해주세요.'}); }
  finally { imagesLoading = false; }
});
editorRouter.get('/comics', async (req,res) => {
  res.set('Cache-Control','no-store');
  try { res.json(await comics.catalog(req.query.refresh==='1')); }
  catch(e) { res.status(502).json({error:e instanceof Error && e.name!=='TimeoutError'?e.message:'만화 목록 확인이 지연되고 있습니다. 다시 시도해주세요.'}); }
});
editorRouter.get('/comics/:number/images', async (req,res) => {
  res.set('Cache-Control','no-store');
  if(!/^\d+$/.test(req.params.number)||typeof req.query.revision!=='string') { res.status(400).json({error:'만화 회차와 버전을 확인해주세요.'});return; }
  if(imagesLoading) { res.status(429).json({error:'다른 이미지를 불러오는 중입니다. 잠시 후 다시 눌러주세요.'});return; }
  imagesLoading=true;
  try { res.json(await comics.images(Number(req.params.number),req.query.revision)); }
  catch(e) { res.status(502).json({error:e instanceof Error && e.name!=='TimeoutError'?e.message:'만화 이미지 확인이 지연되고 있습니다. 다시 시도해주세요.'}); }
  finally { imagesLoading=false; }
});
// Reading these small, authenticated JSON bodies does not consume the single media-work slot.
editorRouter.post('/caption-preview', express.json({ limit: '32kb' }));
editorRouter.post('/voice', express.json({ limit: '16kb' }));
editorRouter.use((req, res, next) => {
  if (req.method !== 'POST' || !['/voice', '/render', '/transcribe', '/caption-preview'].includes(req.path)) { res.status(404).json({ error: '지원하지 않는 편집 요청입니다.' }); return; }
  const uid = res.locals.uid;
  if (active.has(uid) || active.size >= 1) { res.status(429).json({ error: '다른 음성·영상 작업을 처리 중입니다. 완료 후 다시 시도해주세요.' }); return; }
  active.add(uid); res.locals.release = () => active.delete(uid); next();
});

// The preview uses the same local renderer as export, without any model calls.
editorRouter.post('/caption-preview', async (req, res) => {
  let dir: string | undefined;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 45000);
  const cancel = () => { if (!res.writableFinished) abort.abort(); };
  res.on('close', cancel);
  try {
    validatePlan(req.body?.plan);
    const plan = cleanPlanText(req.body.plan);
    if (plan.captionStyle !== 'clinic' && plan.captionStyle !== 'korean') throw Error('한국판 또는 한의원 자막을 선택해주세요.');
    dir = await mkdtemp(path.join(os.tmpdir(), 'ori-caption-preview-'));
    const overlays = [];
    if (plan.captionStyle === 'korean') {
      const generated = await generateKoreanCaptions(plan, dir, true, abort.signal);
      for (const overlay of generated.overlays) overlays.push({start:overlay.start,end:overlay.end,kind:overlay.kind,dataUrl:'data:image/png;base64,'+(await readFile(overlay.path)).toString('base64')});
    } else {
      const generated = await generateClinicOverlays(plan, dir, abort.signal);
      for (const caption of generated.captions) {
        overlays.push({ start: caption.start, end: caption.end, kind: 'caption', dataUrl: 'data:image/png;base64,' + (await readFile(caption.path)).toString('base64') });
      }
      if (generated.brand) overlays.push({ start: generated.brand.start, kind: 'brand', dataUrl: 'data:image/png;base64,' + (await readFile(generated.brand.path)).toString('base64') });
    }
    res.set('Cache-Control', 'no-store').json({ overlays });
  } catch (e) {
    if (!res.headersSent && !res.destroyed) res.status(400).json({ error: e instanceof Error ? e.message : '자막 미리보기를 만들지 못했습니다.' });
  } finally {
    clearTimeout(timeout); res.off('close', cancel); res.locals.release();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

editorRouter.post('/voice', async (req, res) => {
  const abort = new AbortController();
  const cancel = () => { if (!res.writableFinished) abort.abort(); }; res.on('close', cancel);
  try {
    const { text: originalText, voice, style, duration } = req.body;
    const text = typeof originalText === 'string' ? spokenNumbers(originalText) : originalText;
    if (typeof text !== 'string' || !text.trim() || text.length > 1200 || !['Zubenelgenubi', 'Achird', 'Algenib', 'Kore', 'Puck'].includes(voice) || typeof style !== 'string' || style.length > 500 || ![5, 12, 15, 30].includes(duration)) { res.status(400).json({ error: '나레이션과 목소리 설정을 확인해주세요.' }); return; }
    if (!process.env.GEMINI_API_KEY) throw Error('서버의 Gemini 키 설정이 필요합니다.');
    // Never automatically retry a paid generation request.
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(100000)]),
      body: JSON.stringify({ model: process.env.EDITOR_TTS_MODEL || 'gemini-3.8-flash-tts', input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: `한국어 나레이션. ${style}\n가능하면 ${duration}초 안에 자연스럽게 읽으세요.` }] }] }], response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 }, generation_config: { speech_config: [{ voice }] } })
    });
    if (!response.ok) { console.error('Editor TTS HTTP status', response.status); res.status(502).json({ error: `음성 생성 서비스가 응답하지 않았습니다(${response.status}). 자동 재시도하지 않았습니다.` }); return; }
    const result = await response.json();
    res.set('Cache-Control', 'no-store').type('audio/wav').send(audioResponse(result));
  } catch (e) { if (!res.destroyed) res.status(500).json({ error: e instanceof Error ? e.message : '음성 생성 실패' }); }
  finally { res.off('close', cancel); res.locals.release(); }
});

editorRouter.post(['/render','/transcribe'], async (req, res) => {
  const size = Number(req.headers['content-length']);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_MEDIA_REQUEST_BYTES) { res.locals.release(); res.status(413).json({ error: `업로드 요청이 서버 허용량을 넘었습니다. 영상과 음성 합계는 ${MEDIA_UPLOAD_LIMIT_LABEL} 이하여야 합니다.` }); return; }
  let dir: string | undefined; const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 270000);
  const cancel = () => { if (!res.writableFinished) abort.abort(); }; res.on('close', cancel);
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), 'ori-edit-'));
    const upload = multer({ dest: dir, limits: { files: 5, fileSize: MAX_MEDIA_FILE_BYTES, fields: 1, fieldSize: 32000, parts: 6 } }).fields([{ name: 'videos', maxCount: 4 }, { name: 'voice', maxCount: 1 }]);
    await new Promise<void>((resolve, reject) => {
      const stopped = () => { cleanup(); reject(Error('업로드가 중단되었습니다.')); };
      const cleanup = () => { req.off('aborted', stopped); abort.signal.removeEventListener('abort', stopped); };
      req.once('aborted', stopped); abort.signal.addEventListener('abort', stopped, { once: true });
      if (abort.signal.aborted) { stopped(); return; }
      upload(req, res, err => { cleanup(); err ? reject(err) : resolve(); });
    });
    const files = req.files as Record<string, Express.Multer.File[]>;
    validateMediaPayloadSizes(files?.videos || [], files?.voice?.[0]?.size || 0);
    if(req.path==='/transcribe'){
      if(files?.videos?.length!==1||files.voice?.length)throw Error('분석할 파일 하나를 넣어주세요.');
      const result=await transcribe(files.videos[0].path,dir,AbortSignal.any([abort.signal,AbortSignal.timeout(100000)]),req.body.expectedDuration===undefined?undefined:Number(req.body.expectedDuration));
      // An older open tab only understands Word[] and would otherwise mistake
      // unknown speech for silence. Require the review-capable client explicitly.
      if(result.timingWarning&&req.query.timingReview!=='1')throw Error('음성의 자동 시간을 확인하지 못했습니다. 앱을 새로고침한 뒤 다시 준비하면 자막 시간을 직접 확인하며 편집할 수 있습니다.');
      res.set('Cache-Control','no-store').json(result);return;
    }
    if (!files?.videos?.length || (files.voice?.length||0)>1) throw Error('영상과 나레이션 파일을 확인해주세요.');
    const plan=JSON.parse(req.body.plan);
    if(plan.narration?.trim()&&!files.voice?.length)throw Error('해설 음성 파일이 필요합니다.');
    const output = await render(plan, files.videos.map(f => f.path), files.voice?.[0]?.path, dir, abort.signal);
    res.set('Cache-Control', 'no-store');
    await downloadVideo(output, res, abort.signal);
  } catch (e) {
    console.error('Editor render failed', e instanceof Error ? e.message : 'unknown');
    if (!res.headersSent && !res.destroyed && !res.writableEnded) res.status(400).json({ error: e instanceof multer.MulterError && e.code === 'LIMIT_FILE_SIZE' ? `영상과 음성 합계는 ${MEDIA_UPLOAD_LIMIT_LABEL} 이하여야 합니다.` : e instanceof Error ? e.message : '영상 처리 실패' });
  } finally { clearTimeout(timeout); res.off('close', cancel); res.locals.release(); if (dir) await rm(dir, { recursive: true, force: true }); }
});

// Release the slot even when multipart/JSON parsing rejects before a handler runs.
editorRouter.use((error: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  res.locals.release?.();
  if (!res.headersSent) res.status(400).json({ error: '요청 자료가 너무 크거나 형식이 올바르지 않습니다.' });
  else next(error);
});
