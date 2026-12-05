import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, access } from 'node:fs/promises';
import express from 'express';
import { readReleaseCatalog, releaseTitle, releaseCopy, MAX_RELEASE_FILE_BYTES } from '../src/releases/model.ts';
import { createReleaseReader, installReleaseRoutes, RELEASE_FOLDER } from '../server/workflow/releases.ts';

const bytes = Buffer.from('00000020ftypisom-original-video-and-audio');
const hash = createHash('sha256').update(bytes).digest('hex');
const manifestId = 'catalog_abcdefghijklmnopqrstu';
const fileId = 'video_abcdefghijklmnopqrstuvw';
const updatedAt = '2026-12-05T17:30:00+09:00';
function catalog() {
  return {format: 'orihani-releases', version: 1, updatedAt, episodes: [{
    id: 'ep10-20261205', number: 10, title: '안 무서웠는데', completedAt: '2026-12-05T17:09:42+09:00', durationSeconds: 15, status: 'ready',
    summary: '놀이공원에서 허세를 부리는 덕이.', caption: '안 무섭다던 친구.\n사진 앞에서도 같은 말을 할 수 있을까? 🎢',
    hashtags: ['#하찮은오리일상', '#오리한의원', '#놀이공원', '#친구일상', '#릴스'],
    review: {status: 'complete', summary: '사건이 읽힘.', scope: '프레임 표본 확인. 실제 청취 미수행.', url: 'https://chatgpt.com/library?file_id=review&account_id=personal'},
    files: [{key: 'final', kind: 'final', label: '자막 포함 완성본', fileId, filename: '10화 안 무서웠는데.mp4', mimeType: 'video/mp4', sizeBytes: bytes.length, sha256: hash}],
    scenes: [{id: 'C', label: '탑승 중 비명', start: 6, end: 9, status: 'accepted', note: '사용자가 채택한 장면.'}], notes: ['SNS 게시 전.'],
  }]};
}
function setup(options = {}) {
  const state = {time: 100000, pack: catalog(), calls: [], downloaded: 0, ...options};
  const reader = createReleaseReader({key: () => 'server-only-key', now: () => state.time, fetch: async (input, init) => {
    const url = new URL(input); state.calls.push(url);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['x-goog-api-key'], 'server-only-key');
    if (url.pathname === '/drive/v3/files') {
      if (url.searchParams.get('q') === `'${RELEASE_FOLDER}' in parents and trashed = false`) {
        assert.equal(url.searchParams.get('pageSize'), '1000');
        assert.equal(url.searchParams.get('fields'), 'nextPageToken,incompleteSearch,files(id,mimeType,size,trashed)');
        if (state.folderPages) return Response.json(state.folderPages[Number(url.searchParams.get('pageToken') || 0)]);
        return Response.json({files: state.folderMissing ? [] : [{id: fileId, mimeType: 'video/mp4', size: String(bytes.length), trashed: false, ...state.metadata}], ...(state.folderIncomplete ? {incompleteSearch: true} : {})});
      }
      assert.equal(url.searchParams.get('q'), `'${RELEASE_FOLDER}' in parents and name = 'ori_finished_videos.json' and trashed = false`);
      if (state.error) return new Response('', {status: state.error});
      return Response.json({files: state.missing ? [] : [{id: manifestId, name: 'ori_finished_videos.json', mimeType: 'application/json'}], ...(state.incomplete ? {incompleteSearch: true} : {})});
    }
    if (url.pathname.endsWith('/' + manifestId)) return Response.json(state.pack);
    assert.equal(url.pathname, '/drive/v3/files/' + fileId);
    assert.equal(url.searchParams.get('alt'), 'media');
    state.downloaded++;
    if (state.response) return state.response();
    return new Response(state.bytes || bytes, {headers: {'Content-Type': 'video/mp4'}});
  }});
  return {reader, state};
}

test('copy format has episode number, exact body and five hashtags without labels', () => {
  const pack = catalog();
  assert.deepEqual(readReleaseCatalog(JSON.stringify(pack)), pack);
  assert.deepEqual(readReleaseCatalog(pack), pack);
  assert.equal(releaseTitle(pack.episodes[0]), '10화 안 무서웠는데');
  assert.equal(releaseCopy(pack.episodes[0]), '10화 안 무서웠는데\n\n안 무섭다던 친구.\n사진 앞에서도 같은 말을 할 수 있을까? 🎢\n\n#하찮은오리일상 #오리한의원 #놀이공원 #친구일상 #릴스');
});
test('reject unsafe identities, duplicate finals, bad links, impossible scene links and invalid sizes', () => {
  const mutations = [
    p => p.episodes.push(p.episodes[0]), p => p.episodes[0].id = '../elsewhere',
    p => p.episodes[0].files[0].fileId = 'https://attacker.invalid/file',
    p => p.episodes[0].files[0].filename = '../video.mp4', p => p.episodes[0].files[0].filename = 'bad\r\nheader.mp4',
    p => p.episodes[0].files[0].sizeBytes = MAX_RELEASE_FILE_BYTES + 1,
    p => p.episodes[0].files[0].sha256 = 'not-a-hash',
    p => p.episodes[0].files.push({...p.episodes[0].files[0], key: 'other-final'}),
    p => p.episodes[0].review.url = 'javascript:alert(1)', p => p.episodes[0].review.url = 'https://chatgpt.com.evil.invalid/review',
    p => p.episodes[0].scenes[0].fileKey = 'unknown', p => p.episodes[0].scenes[0].end = 16,
    p => p.episodes[0].title = '10화 안 무서웠는데', p => p.episodes[0].hashtags.pop(),
  ];
  for (const mutate of mutations) { const pack = catalog(); mutate(pack); assert.throws(() => readReleaseCatalog(pack)); }
});
test('fixed catalog lookup coalesces concurrent fetches; refreshed malformed content never falls back', async () => {
  const {reader, state} = setup();
  const values = await Promise.all([reader.catalog(), reader.catalog(), reader.catalog()]);
  assert.deepEqual(values, [catalog(), catalog(), catalog()]);
  assert.equal(state.calls.length, 2);
  await reader.catalog(true); assert.equal(state.calls.length, 2);
  state.time += 5001; state.pack = {};
  await assert.rejects(reader.catalog(true), /목록 형식/);
  // A failed explicit refresh invalidates old data even inside its former TTL.
  await assert.rejects(reader.catalog(), /목록 형식/);
});
test('registered empty list differs from absent catalog and incomplete Drive lookup', async () => {
  const empty = catalog(); empty.episodes = [];
  assert.deepEqual(await setup({pack: empty}).reader.catalog(), empty);
  await assert.rejects(setup({missing: true}).reader.catalog(), /아직 등록/);
  await assert.rejects(setup({incomplete: true}).reader.catalog(), /모두 확인/);
});
test('file requests reject stale revision and unknown file before retrieving any media', async () => {
  const {reader, state} = setup();
  await assert.rejects(reader.download('ep10-20261205', 'final', '2026-12-04T00:00:00Z'), error => error.status === 409);
  await assert.rejects(reader.download('ep10-20261205', 'anything-else', updatedAt), error => error.status === 404);
  await assert.rejects(reader.download('another-episode', 'final', updatedAt), error => error.status === 404);
  assert.equal(state.downloaded, 0);
});
test('valid video and audio bytes are unchanged and temporary download is explicitly cleaned up', async () => {
  const {reader} = setup();
  const asset = await reader.download('ep10-20261205', 'final', updatedAt);
  assert.deepEqual(await readFile(asset.path), bytes);
  assert.equal(asset.file.filename, '10화 안 무서웠는데.mp4');
  await asset.dispose(); await assert.rejects(access(asset.path));
});
test('public metadata without parents downloads only after fixed-folder membership proof', async () => {
  const {reader, state} = setup({metadata: {parents: undefined}});
  const asset = await reader.download('ep10-20261205', 'final', updatedAt);
  try { assert.deepEqual(await readFile(asset.path), bytes); } finally { await asset.dispose(); }
  assert.ok(state.calls.some(url => url.searchParams.get('q') === `'${RELEASE_FOLDER}' in parents and trashed = false`));
  assert.ok(state.calls.every(url => !url.pathname.endsWith('/' + fileId) || url.searchParams.get('alt') === 'media'));
});
test('folder pagination finds listed files while missing or incomplete membership blocks bytes', async () => {
  const pages = [{files: [{id: 'unrelated_abcdefghijklmnopqr', mimeType: 'text/plain', size: '3'}], nextPageToken: '1'},
    {files: [{id: fileId, mimeType: 'video/mp4', size: String(bytes.length)}]}];
  const {reader, state} = setup({folderPages: pages});
  const asset = await reader.download('ep10-20261205', 'final', updatedAt);
  try { assert.deepEqual(await readFile(asset.path), bytes); } finally { await asset.dispose(); }
  assert.ok(state.calls.some(url => url.searchParams.get('pageToken') === '1'));
  for (const options of [{folderMissing: true}, {folderIncomplete: true}, {folderPages: [pages[0], {files: [], incompleteSearch: true}]},
    {folderPages: [{files: [], nextPageToken: '1'}, {files: [], nextPageToken: '1'}]}]) {
    const denied = setup(options);
    await assert.rejects(denied.reader.download('ep10-20261205', 'final', updatedAt));
    assert.equal(denied.state.downloaded, 0);
  }
});
test('folder, metadata and byte-integrity mismatches prevent an incorrect download', async () => {
  for (const metadata of [{parents: ['outside-folder']}, {trashed: true}, {size: String(bytes.length + 1)}, {mimeType: 'text/html'}, {id: 'other-file-id'}]) {
    const {reader, state} = setup({metadata});
    await assert.rejects(reader.download('ep10-20261205', 'final', updatedAt)); assert.equal(state.downloaded, 0);
  }
  const changed = Buffer.from(bytes); changed[changed.length - 1] ^= 1;
  await assert.rejects(setup({bytes: changed}).reader.download('ep10-20261205', 'final', updatedAt), /확인된 원본/);
  await assert.rejects(setup({bytes: bytes.subarray(1)}).reader.download('ep10-20261205', 'final', updatedAt), /끝까지 완료/);
  await assert.rejects(setup({bytes: Buffer.concat([bytes, bytes])}).reader.download('ep10-20261205', 'final', updatedAt), /허용 크기/);
});
test('misleading content type and length are rejected without accepting login HTML as video', async () => {
  await assert.rejects(setup({response: () => new Response('<html>login</html>', {headers: {'Content-Type': 'text/html'}})}).reader.download('ep10-20261205', 'final', updatedAt), /파일 형식/);
  await assert.rejects(setup({response: () => new Response(bytes, {headers: {'Content-Length': '1000000'}})}).reader.download('ep10-20261205', 'final', updatedAt), /파일 크기/);
});
test('aborted video request never returns a completed download', async () => {
  const {reader, state} = setup();
  const abort = new AbortController(); abort.abort();
  await assert.rejects(reader.download('ep10-20261205', 'final', updatedAt, abort.signal), {name: 'AbortError'});
  assert.equal(state.downloaded, 0);
});
test('routes preserve parent auth and stream Korean attachment filename with exact original bytes', async () => {
  const {reader} = setup(); const app = express(), router = express.Router();
  router.use((req, res, next) => req.headers.authorization === 'Bearer test' ? next() : res.status(401).json({error: '로그인'}));
  installReleaseRoutes(router, reader); app.use('/api/editor', router);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/editor`;
  try {
    assert.equal((await fetch(`${base}/releases`)).status, 401);
    const headers = {Authorization: 'Bearer test'};
    assert.deepEqual(await (await fetch(`${base}/releases`, {headers})).json(), catalog());
    const response = await fetch(`${base}/releases/ep10-20261205/files/final?revision=${encodeURIComponent(updatedAt)}`, {headers});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-length'), null);
    assert.match(response.headers.get('content-disposition'), /filename\*=UTF-8''10/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal((await fetch(`${base}/releases/ep10-20261205/files/final?revision=old`, {headers})).status, 409);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
