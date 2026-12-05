import type { RequestHandler } from 'express';

// Public Firebase app configuration. Server credentials never enter the browser.
const WEB_KEY = 'AIzaSyCtEbU2W0VZdxN45JVOdYtaxwe5tSg2bjY';
const DATABASE = 'ai-studio-f376a0b6-5958-49f8-a6f5-7097ff44e246';
export const ACCESS_POLICY = 'approved-users' as string;
const OWNER = 'kanata840@gmail.com';
export type AppUser = { uid: string; email: string };

export async function verifyApprovedUser(user: AppUser, token: string, request: typeof fetch = fetch): Promise<AppUser> {
  if (user.email === OWNER) return user;
  // Match the existing admin workflow: email document ID plus a user/admin level.
  // Read on every request so removal takes effect before the next paid operation.
  const url = `https://firestore.googleapis.com/v1/projects/gen-lang-client-0165298283/databases/${DATABASE}/documents/approved_users/${encodeURIComponent(user.email.toLowerCase().trim())}`;
  const response = await request(url, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw Error([403, 404].includes(response.status) ? 'APPROVAL_REQUIRED' : 'AUTH_UNAVAILABLE');
  const level = (await response.json()).fields?.level?.stringValue;
  if (!['user', 'admin'].includes(level)) throw Error('APPROVAL_REQUIRED');
  return user;
}

export async function verifyAppUser(token: unknown, request: typeof fetch = fetch): Promise<AppUser> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) throw Error('AUTH_REQUIRED');
  const lookup = await request(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${WEB_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!lookup.ok) throw Error(lookup.status >= 500 || lookup.status === 429 ? 'AUTH_UNAVAILABLE' : 'AUTH_REQUIRED');
  const account = (await lookup.json()).users?.[0];
  if (typeof account?.localId !== 'string' || typeof account.email !== 'string' || account.disabled || account.emailVerified !== true) throw Error('AUTH_REQUIRED');
  // The lookup verified the signed token. Reject sessions authenticated before account revocation.
  if (account.validSince !== undefined) {
    const cutoff = typeof account.validSince === 'string' && /^\d+$/.test(account.validSince) ? Number(account.validSince) : account.validSince;
    let authTime: unknown;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) throw Error();
      authTime = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).auth_time;
    } catch { throw Error('AUTH_REQUIRED'); }
    if (!Number.isSafeInteger(cutoff) || cutoff < 0 || typeof authTime !== 'number' ||
      !Number.isSafeInteger(authTime) || authTime < cutoff) throw Error('AUTH_REQUIRED');
  }
  return verifyApprovedUser({ uid: account.localId, email: account.email.toLowerCase().trim() }, token, request);
}

// Checked before large JSON bodies or any paid model call.
export function authenticatedApi(verify = verifyAppUser): RequestHandler {
  const buckets = new Map<string, { start: number; count: number; active: number }>();
  let verifying = 0;
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) { res.status(401).json({ error: '로그인 후 사용해주세요.' }); return; }
    if (verifying >= 64) { res.status(429).json({ error: '요청이 많습니다. 잠시 후 다시 시도해주세요.' }); return; }
    verifying++;
    let user: AppUser;
    try { user = await verify(token); }
    catch (error) {
      const reason = error instanceof Error ? error.message : '';
      const status = reason === 'AUTH_REQUIRED' ? 401 : reason === 'APPROVAL_REQUIRED' ? 403 : 503;
      res.status(status).json({ error: status === 403 ? '사용 권한이 없습니다.' : status === 401 ? '로그인을 다시 확인해주세요.' : '로그인 확인 서비스에 일시적으로 연결할 수 없습니다.' });
      return;
    } finally { verifying--; }
    const now = Date.now();
    for (const [uid, bucket] of buckets) if (!bucket.active && now - bucket.start >= 60000) buckets.delete(uid);
    let bucket = buckets.get(user.uid);
    if (!bucket) {
      if (buckets.size >= 4096) { res.status(503).json({ error: '잠시 후 다시 시도해주세요.' }); return; }
      bucket = { start: now, count: 0, active: 0 }; buckets.set(user.uid, bucket);
    }
    if (now - bucket.start >= 60000) { bucket.start = now; bucket.count = 0; }
    // Generous burst allowance retains multi-agent, image and document batch generation.
    if (bucket.count >= 600 || bucket.active >= 32) {
      res.set('Retry-After', '5').status(429).json({ error: '진행 중인 요청을 마친 후 다시 시도해주세요.' }); return;
    }
    bucket.count++; bucket.active++;
    let released = false;
    const release = () => { if (!released) { released = true; bucket!.active--; } };
    res.once('finish', release); res.once('close', release);
    res.locals.uid = user.uid;
    next();
  };
}
export const requireUser = authenticatedApi();
