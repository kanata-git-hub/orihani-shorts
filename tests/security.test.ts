import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { verifyAppUser, authenticatedApi } from '../serverSecurity.ts';

const token = 'synthetic-firebase-token-for-local-tests';
const account = { localId: 'user-one', email: 'member@example.test', emailVerified: true };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('rejects missing, invalid, disabled and unverified identities before access checks', async () => {
  let calls = 0;
  await assert.rejects(verifyAppUser(undefined, async () => { calls++; return reply({}); }), /AUTH_REQUIRED/);
  assert.equal(calls, 0);
  await assert.rejects(verifyAppUser(token, async () => reply({}, 400)), /AUTH_REQUIRED/);
  for (const change of [{ disabled: true }, { emailVerified: false }, { localId: null }]) {
    await assert.rejects(verifyAppUser(token, async () => reply({ users: [{ ...account, ...change }] })), /AUTH_REQUIRED/);
  }
});

test('owner and existing email-ID approvals retain access without a new approval schema', async () => {
  const owner = await verifyAppUser(token, async () => reply({ users: [{ ...account, email: 'kanata840@gmail.com' }] }));
  assert.equal(owner.uid, 'user-one');
  const requests: string[] = [];
  const user = await verifyAppUser(token, async (url, options) => {
    requests.push(String(url));
    assert.equal(options?.redirect, 'error');
    if (String(url).includes('accounts:lookup')) return reply({ users: [account] });
    assert.equal((options!.headers as Record<string, string>).Authorization, `Bearer ${token}`);
    assert.ok(String(url).endsWith('/approved_users/member%40example.test'));
    return reply({ fields: { level: { stringValue: 'user' } } });
  });
  assert.equal(user.uid, 'user-one');
  assert.equal(requests.length, 2);
});

test('unapproved accounts fail closed and identity outages do not grant access', async () => {
  await assert.rejects(verifyAppUser(token, async () => reply({}, 503)), /AUTH_UNAVAILABLE/);
  for (const [approval, status, error] of [[{}, 404, 'APPROVAL_REQUIRED'], [{}, 403, 'APPROVAL_REQUIRED'], [{}, 503, 'AUTH_UNAVAILABLE'], [{}, 429, 'AUTH_UNAVAILABLE'], [{}, 200, 'APPROVAL_REQUIRED'], [{ fields: { level: { stringValue: 'owner' } } }, 200, 'APPROVAL_REQUIRED']] as const) {
    await assert.rejects(verifyAppUser(token, async url => String(url).includes('accounts:lookup') ? reply({ users: [account] }) : reply(approval, status)), new RegExp(error));
  }
});

test('removing approval denies the next generation request with the same verified token before parsing', async () => {
  let approved = true, paidCalls = 0, approvalReads = 0;
  const verify = (value: unknown) => verifyAppUser(value, async url => {
    if (String(url).includes('accounts:lookup')) return reply({ users: [account] });
    approvalReads++;
    return approved ? reply({ fields: { level: { stringValue: 'admin' } } }) : reply({}, 404);
  });
  const app = express();
  app.post(['/api/generate', '/api/generate-image'], authenticatedApi(verify), express.json(), (_req, res) => { paidCalls++; res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    for (const endpoint of ['/api/generate', '/api/generate-image']) {
      approved = true;
      assert.equal((await fetch(base + endpoint, { method: 'POST', headers, body: '{}' })).status, 200);
      approved = false;
      assert.equal((await fetch(base + endpoint, { method: 'POST', headers, body: '{invalid-json' })).status, 403);
    }
    assert.equal(paidCalls, 2); assert.equal(approvalReads, 4);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('real HTTP middleware blocks unauthenticated calls before body parsing and preserves authorized JSON', async () => {
  const app = express(); let paidCalls = 0;
  app.use('/api', authenticatedApi(async value => {
    if (value === 'bad') throw Error('AUTH_REQUIRED');
    if (value === 'unapproved') throw Error('APPROVAL_REQUIRED');
    if (value === 'offline') throw Error('AUTH_UNAVAILABLE');
    return { uid: 'user-one', email: account.email };
  }));
  app.use(express.json());
  app.post('/api/generate', (req, res) => { paidCalls++; res.json({ input: req.body, uid: res.locals.uid }); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/generate`;
  try {
    const missing = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid-json' });
    assert.equal(missing.status, 401);
    for (const [value, expected] of [['bad', 401], ['unapproved', 403], ['offline', 503]] as const) {
      assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${value}` } })).status, expected);
    }
    assert.equal(paidCalls, 0);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ prompt: '기존 프롬프트', image: 'unchanged' }) });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { input: { prompt: '기존 프롬프트', image: 'unchanged' }, uid: 'user-one' });
    assert.equal(paidCalls, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('trusted accounts lookup enforces the current session cutoff including equal seconds', async () => {
  const signedForTest = (authTime: unknown) => 'header.' + Buffer.from(JSON.stringify({ auth_time:authTime })).toString('base64url') + '.test-signature';
  const lookup = (validSince: unknown) => async (url: any) => String(url).includes('accounts:lookup') ? reply({ users: [{ ...account, validSince }] }) : reply({ fields: { level: { stringValue: 'user' } } });
  await assert.rejects(verifyAppUser(signedForTest(100),lookup('101')), /AUTH_REQUIRED/);
  await assert.rejects(verifyAppUser(signedForTest('102'),lookup('101')), /AUTH_REQUIRED/);
  await assert.rejects(verifyAppUser('not-a-token-with-claims',lookup('101')), /AUTH_REQUIRED/);
  for (const value of [null, '', 'abc', -1, 1.5, '9007199254740992']) {
    await assert.rejects(verifyAppUser(signedForTest(102),lookup(value)), /AUTH_REQUIRED/);
  }
  for (const authTime of [101,102]) {
    assert.equal((await verifyAppUser(signedForTest(authTime),lookup('101'))).uid, account.localId);
  }
});
