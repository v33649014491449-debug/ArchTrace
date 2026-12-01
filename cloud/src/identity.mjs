import { getAddress, verifyMessage } from 'ethers';

const cookieName = '__Host-archtrace_session';
const sessionLifetime = 8 * 60 * 60;
const challengeLifetime = 5 * 60 * 1000;
const iterations = 100000;
const providers = { github: false, google: false, linkedin: false };
const encoder = new TextEncoder();
const publicColumns = 'u.id,u.name,u.email,u.organization,u.role_requested,u.wallet_address,u.wallet_verified_at,u.created_at';
const identityRoutes = new Set([
  'GET /api/session', 'POST /api/register', 'POST /api/login', 'POST /api/logout',
  'POST /api/profile', 'POST /api/wallet/challenge', 'POST /api/wallet/verify', 'DELETE /api/wallet'
]);

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

class IdentityError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function input(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
    throw new IdentityError(415, 'JSON_REQUIRED', '请以 JSON 提交请求。');
  }
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = '', size = 0;
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 32768) {
          await reader.cancel();
          throw new IdentityError(413, 'BODY_TOO_LARGE', '请求内容超过允许大小。');
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { reader.releaseLock(); }
  }
  let value;
  try { value = JSON.parse(text); } catch {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new IdentityError(400, 'INVALID_JSON', '请求内容不是有效的 JSON 对象。');
  }
  return value;
}

function field(value, label, max, optional = false) {
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.trim().length > max) {
    throw new IdentityError(400, 'INVALID_INPUT', label + '格式不正确，最多允许' + max + '个字符。');
  }
  return value.trim();
}

const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const randomToken = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const cookie = (token, age) => cookieName + '=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + age;

async function cookieHash(request) {
  const entry = (request.headers.get('Cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='));
  const token = entry?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
}

function userView(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, email: row.email, avatar: '', organization: row.organization,
    roleRequested: row.role_requested, emailVerified: false, organizationVerified: false,
    roleStatus: 'self-declared', platforms: { github: null, google: null, linkedin: null },
    createdAt: row.created_at,
    wallet: row.wallet_address ? { address: row.wallet_address, chainId: 10143,
      verifiedAt: row.wallet_verified_at, proof: 'control-only' } : null
  };
}

async function session(request, env) {
  const hash = await cookieHash(request);
  if (!hash) return null;
  const row = await env.DB.prepare('SELECT ' + publicColumns + ' FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?')
    .bind(hash, Date.now()).first();
  return row ? { hash, user: userView(row) } : null;
}

export async function getSession(request, env) {
  return (await session(request, env))?.user || null;
}

async function userById(db, id) {
  return userView(await db.prepare('SELECT ' + publicColumns + ' FROM users u WHERE id=?').bind(id).first());
}

async function derivePassword(password, salt, rounds) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512',
    salt: Uint8Array.from(salt.match(/../g), byte => parseInt(byte, 16)), iterations: rounds }, key, 256));
}

function matchesHash(actual, expected) {
  let difference = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

async function limitAttempts(request, db) {
  const key = await digest('auth:' + (request.headers.get('CF-Connecting-IP') || 'unknown'));
  const windowStart = Math.floor(Date.now() / 60000) * 60000;
  const attempt = await db.prepare('INSERT INTO auth_attempts(source_hash,window_start,hits) VALUES(?,?,1) ON CONFLICT(source_hash) DO UPDATE SET hits=CASE WHEN window_start=excluded.window_start THEN hits+1 ELSE 1 END,window_start=excluded.window_start RETURNING hits')
    .bind(key, windowStart).first();
  if (attempt.hits > 20) throw new IdentityError(429, 'SLOW_DOWN', '登录请求过于频繁，请一分钟后重试。');
  await db.prepare('DELETE FROM auth_attempts WHERE source_hash IN (SELECT source_hash FROM auth_attempts WHERE window_start<? LIMIT 20)')
    .bind(windowStart - 60000).run();
}

async function authenticate(request, env, register) {
  const db = env.DB;
  await limitAttempts(request, db);
  const data = await input(request);
  const email = field(data.email, '邮箱', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new IdentityError(400, 'INVALID_EMAIL', '请填写完整邮箱地址。');
  const password = data.password;
  if (typeof password !== 'string' || password.length < 10 || encoder.encode(password).length > 1024) {
    throw new IdentityError(400, 'PASSWORD_LENGTH', '密码至少10个字符，且不超过1024字节。');
  }
  const statements = [];
  let id;
  if (register) {
    const name = field(data.name, '姓名或显示名', 60);
    id = crypto.randomUUID();
    const salt = randomToken(16);
    const hash = await derivePassword(password, salt, iterations);
    statements.push(db.prepare('INSERT INTO users(id,name,email,password_salt,password_hash,password_iterations,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(id, name, email, salt, hash, iterations, new Date().toISOString()));
  } else {
    const row = await db.prepare('SELECT id,password_salt,password_hash,password_iterations FROM users WHERE email=?').bind(email).first();
    const hash = await derivePassword(password, row?.password_salt || '00'.repeat(16), row?.password_iterations || iterations);
    if (!matchesHash(hash, row?.password_hash || '00'.repeat(32)) || !row) {
      throw new IdentityError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确。');
    }
    id = row.id;
  }
  const oldHash = await cookieHash(request);
  if (oldHash) statements.push(db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(oldHash));
  statements.push(db.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? LIMIT 50)').bind(Date.now()));
  const token = randomToken(32);
  statements.push(db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .bind(await digest(token), id, Date.now() + sessionLifetime * 1000));
  try {
    await db.batch(statements);
  } catch (error) {
    if (register && /UNIQUE constraint failed: users\.email/i.test(String(error) + ' ' + String(error.cause))) {
      throw new IdentityError(409, 'EMAIL_EXISTS', '这个邮箱已有账号，请直接登录。');
    }
    throw error;
  }
  return json({ user: await userById(db, id) }, register ? 201 : 200, { 'Set-Cookie': cookie(token, sessionLifetime) });
}

async function issueChallenge(db, current, body, origin) {
  if (Number(body.chainId) !== 10143) throw new IdentityError(400, 'WRONG_CHAIN', '本轮绑定只接受 Monad Testnet（10143）。');
  let address;
  try { address = getAddress(body.address); } catch { throw new IdentityError(400, 'INVALID_ADDRESS', '钱包地址格式不正确。'); }
  const nonce = randomToken(16);
  const now = Date.now();
  const expires = now + challengeLifetime;
  const expiry = new Date(expires).toISOString();
  const message = [
    new URL(origin).host + ' wants you to sign in with your Ethereum account:', address, '',
    'Bind this wallet to your ArchTrace account. This proves key control only; it does not grant a project role.', '',
    'URI: ' + origin, 'Version: 1', 'Chain ID: 10143', 'Nonce: ' + nonce, 'Issued At: ' + new Date(now).toISOString(),
    'Expiration Time: ' + expiry, 'Request ID: ' + current.user.id
  ].join('\n');
  const result = await db.prepare('INSERT INTO wallet_challenges(session_hash,address,origin,message,expires_at) SELECT token_hash,?,?,?,? FROM sessions WHERE token_hash=? AND expires_at>? ON CONFLICT(session_hash) DO UPDATE SET address=excluded.address,origin=excluded.origin,message=excluded.message,expires_at=excluded.expires_at')
    .bind(address, origin, message, expires, current.hash, now).run();
  if (!result.meta.changes) throw new IdentityError(401, 'SIGN_IN_REQUIRED', '请先登录工作账号。');
  return json({ message, nonce, expiresAt: expiry });
}

async function verifyChallenge(db, current, body, origin) {
  const challenge = await db.prepare('DELETE FROM wallet_challenges WHERE session_hash=? RETURNING address,origin,message,expires_at')
    .bind(current.hash).first();
  if (!challenge) throw new IdentityError(409, 'CHALLENGE_CONSUMED', '签名请求不存在或已使用，请重新发起绑定。');
  if (challenge.expires_at <= Date.now() || challenge.origin !== origin || challenge.message !== body.message) {
    throw new IdentityError(400, 'CHALLENGE_MISMATCH', '签名内容、登录会话或有效期不匹配，请重新发起。');
  }
  let signer;
  try { signer = getAddress(verifyMessage(challenge.message, body.signature)); }
  catch { throw new IdentityError(400, 'INVALID_SIGNATURE', '无法验证钱包签名，请重新连接并签名。'); }
  if (signer !== challenge.address) throw new IdentityError(400, 'WRONG_SIGNER', '签名钱包与申请绑定的钱包不同。');
  const change = await db.prepare('UPDATE users SET wallet_address=?,wallet_verified_at=? WHERE id=? AND EXISTS (SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?) AND NOT EXISTS (SELECT 1 FROM users WHERE wallet_address=? AND id<>?)')
    .bind(signer, new Date().toISOString(), current.user.id, current.hash, Date.now(), signer, current.user.id).run();
  if (!change.meta.changes) {
    const active = await db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?').bind(current.hash, Date.now()).first();
    if (!active) throw new IdentityError(401, 'SIGN_IN_REQUIRED', '请重新登录工作账号。');
    throw new IdentityError(409, 'WALLET_IN_USE', '该钱包已绑定另一个账号，请先在原账号解绑。');
  }
  const user = await userById(db, current.user.id);
  return json({ user, wallet: user.wallet });
}

export async function identity(request, env, url) {
  const path = url.pathname;
  if (path.startsWith('/api/auth/')) {
    return json({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: '这个第三方登录尚未配置，请使用邮箱账号。' } }, 503);
  }
  if (!identityRoutes.has(request.method + ' ' + path)) return null;
  try {
    if (path === '/api/session') return json({ user: await getSession(request, env), providers, mode: 'public' });
    if (path === '/api/login' || path === '/api/register') return await authenticate(request, env, path === '/api/register');
    const current = await session(request, env);
    const db = env.DB;
    if (path === '/api/logout') {
      if (current) await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(current.hash).run();
      return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
    }
    if (!current) throw new IdentityError(401, 'SIGN_IN_REQUIRED', '请先登录工作账号。');
    if (path === '/api/wallet') {
      await db.batch([
        db.prepare('DELETE FROM wallet_challenges WHERE session_hash IN (SELECT token_hash FROM sessions WHERE user_id=?)').bind(current.user.id),
        db.prepare('UPDATE users SET wallet_address=NULL,wallet_verified_at=NULL WHERE id=?').bind(current.user.id)
      ]);
      return json({ user: await userById(db, current.user.id) });
    }
    const body = await input(request);
    if (path === '/api/wallet/challenge') return await issueChallenge(db, current, body, url.origin);
    if (path === '/api/wallet/verify') return await verifyChallenge(db, current, body, url.origin);
    // COALESCE leaves a field untouched when another tab updates a different profile field.
    const name = body.name == null ? null : field(body.name, '显示名', 60);
    const org = body.organization == null ? null : field(body.organization, '单位', 120, true);
    const role = body.roleRequested == null ? null : field(body.roleRequested, '申请岗位', 60, true);
    await db.prepare('UPDATE users SET name=COALESCE(?,name),organization=COALESCE(?,organization),role_requested=COALESCE(?,role_requested) WHERE id=?')
      .bind(name, org, role, current.user.id).run();
    return json({ user: await userById(db, current.user.id) });
  } catch (error) {
    if (error instanceof IdentityError) return json({ error: { code: error.code, message: error.message } }, error.status);
    throw error;
  }
}
