import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { getAddress, verifyMessage } from 'ethers';
import { AppError, requireText } from './store.mjs';

const deriveKey = promisify(scrypt);
const SESSION_LIFETIME = 8 * 60 * 60 * 1000;
const CHALLENGE_LIFETIME = 5 * 60 * 1000;
const cookieName = 'archtrace_session';
const tokenHash = value => createHash('sha256').update(value).digest('hex');

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id, name: user.name, email: user.email, avatar: user.avatar || '',
    organization: user.organization || '', roleRequested: user.roleRequested || '设计单位',
    emailVerified: false, organizationVerified: false, roleStatus: 'self-declared', wallet: user.wallet || null,
    platforms: { github: null, google: null, linkedin: null }, createdAt: user.createdAt
  };
}

export function createAccounts(store, { now = Date.now } = {}) {
  const sessions = new Map();
  const listeners = new Set();
  const endSession = key => {
    if (!sessions.delete(key)) return;
    for (const listener of listeners) listener(key);
  };
  const prune = () => { for (const [key, value] of sessions) if (value.expiresAt <= now()) endSession(key); };
  const issueSession = userId => {
    prune();
    const token = randomBytes(32).toString('hex');
    sessions.set(tokenHash(token), { userId, expiresAt: now() + SESSION_LIFETIME, challenge: null });
    return `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_LIFETIME / 1000}`;
  };
  const session = request => {
    prune();
    const token = (request.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const key = tokenHash(token);
    const value = sessions.get(key);
    if (!value) return null;
    const user = store.read().users.find(item => item.id === value.userId);
    return user ? { key, ...value, user } : null;
  };
  const requireSession = request => {
    const value = session(request);
    if (!value) throw new AppError(401, 'SIGN_IN_REQUIRED', '请先登录你的本地工作账号。');
    return value;
  };
  const normalizeEmail = raw => {
    const email = requireText(raw, '邮箱', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'INVALID_EMAIL', '请填写完整邮箱地址。');
    return email;
  };
  const validPassword = password => {
    if (typeof password !== 'string' || password.length < 10 || Buffer.byteLength(password) > 1024) {
      throw new AppError(400, 'PASSWORD_LENGTH', '密码至少10个字符，且不超过1024字节。');
    }
    return password;
  };
  return {
    session, requireSession, publicUser, prune,
    onSessionEnd(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async register(input) {
      const name = requireText(input.name, '姓名或显示名', 60);
      const email = normalizeEmail(input.email);
      const password = validPassword(input.password);
      const salt = randomBytes(16).toString('hex');
      const passwordHash = (await deriveKey(password, salt, 64)).toString('hex');
      const user = await store.transact(state => {
        if (state.users.some(item => item.email === email)) throw new AppError(409, 'EMAIL_EXISTS', '这个邮箱已有本地账号，请直接登录。');
        const next = { id: randomUUID(), name, email, salt, passwordHash, createdAt: new Date(now()).toISOString() };
        state.users.push(next);
        return next;
      });
      return { user: publicUser(user), cookie: issueSession(user.id) };
    },
    async login(input) {
      const email = normalizeEmail(input.email);
      const password = validPassword(input.password);
      const user = store.read().users.find(item => item.email === email);
      const derived = await deriveKey(password, user?.salt || '00000000000000000000000000000000', 64);
      const expected = Buffer.from(user?.passwordHash || '0'.repeat(128), 'hex');
      if (!user || !timingSafeEqual(derived, expected)) throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确。');
      return { user: publicUser(user), cookie: issueSession(user.id) };
    },
    logout(request) {
      const existing = session(request);
      if (existing) endSession(existing.key);
      return `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
    },
    async profile(request, input) {
      const current = requireSession(request);
      const name = requireText(input.name ?? current.user.name, '显示名', 60);
      const organization = String(input.organization ?? current.user.organization ?? '').trim();
      const roleRequested = String(input.roleRequested ?? current.user.roleRequested ?? '设计单位').trim();
      if (organization.length > 120 || roleRequested.length > 60) throw new AppError(400, 'INVALID_INPUT', '单位或申请岗位文字过长。');
      return store.transact(state => {
        const user = state.users.find(item => item.id === current.user.id);
        Object.assign(user, { name, organization, roleRequested });
        return publicUser(user);
      });
    },
    challenge(request, input, origin) {
      const current = requireSession(request);
      if (Number(input.chainId) !== 10143) throw new AppError(400, 'WRONG_CHAIN', '本轮绑定只接受 Monad Testnet（10143）。');
      let address;
      try { address = getAddress(input.address); } catch { throw new AppError(400, 'INVALID_ADDRESS', '钱包地址格式不正确。'); }
      const nonce = randomBytes(16).toString('hex');
      const issuedAt = now();
      const expiresAt = issuedAt + CHALLENGE_LIFETIME;
      const message = `${new URL(origin).host} wants you to sign in with your Ethereum account:\n${address}\n\nBind this wallet to your ArchTrace local account. This proves key control only; it does not grant a project role.\n\nURI: ${origin}\nVersion: 1\nChain ID: 10143\nNonce: ${nonce}\nIssued At: ${new Date(issuedAt).toISOString()}\nExpiration Time: ${new Date(expiresAt).toISOString()}\nRequest ID: ${current.user.id}`;
      sessions.get(current.key).challenge = { message, address, nonce, expiresAt, origin, userId: current.user.id };
      return { message, nonce, expiresAt: new Date(expiresAt).toISOString() };
    },
    async verify(request, input, origin) {
      const current = requireSession(request);
      const challenge = sessions.get(current.key).challenge;
      if (!challenge) throw new AppError(409, 'CHALLENGE_CONSUMED', '签名请求不存在或已使用，请重新发起绑定。');
      sessions.get(current.key).challenge = null;
      if (challenge.expiresAt <= now() || challenge.origin !== origin || challenge.userId !== current.user.id || challenge.message !== input.message) {
        throw new AppError(400, 'CHALLENGE_MISMATCH', '签名内容、登录会话或有效期不匹配，请重新发起。');
      }
      let signer;
      try { signer = getAddress(verifyMessage(challenge.message, input.signature)); }
      catch { throw new AppError(400, 'INVALID_SIGNATURE', '无法验证钱包签名，请重新连接并签名。'); }
      if (signer !== challenge.address) throw new AppError(400, 'WRONG_SIGNER', '签名钱包与申请绑定的钱包不同。');
      return store.transact(state => {
        if (state.users.some(user => user.id !== current.user.id && user.wallet?.address.toLowerCase() === signer.toLowerCase())) {
          throw new AppError(409, 'WALLET_IN_USE', '该钱包已绑定另一个本地账号，请先在原账号解绑。');
        }
        const user = state.users.find(item => item.id === current.user.id);
        user.wallet = { address: signer, chainId: 10143, verifiedAt: new Date(now()).toISOString(), proof: 'control-only' };
        return publicUser(user);
      });
    },
    async unlink(request) {
      const current = requireSession(request);
      sessions.get(current.key).challenge = null;
      return store.transact(state => {
        const user = state.users.find(item => item.id === current.user.id);
        user.wallet = null;
        return publicUser(user);
      });
    }
  };
}
