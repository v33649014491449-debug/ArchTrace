import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { openStore, AppError } from './services/store.mjs';
import { createAccounts } from './services/accounts.mjs';
import { createWorkgroup, MAX_FILE_BYTES } from './services/workgroup.mjs';
import { createLiveFeed } from './services/live.mjs';
import { serveStatic } from './services/static.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const providers = { github: false, google: false, linkedin: false };
const json = (response, status, body, headers = {}) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(body));
};
async function readBody(request, limit = 32 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) throw new AppError(413, 'BODY_TOO_LARGE', '请求内容超过允许大小。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJSON(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new AppError(415, 'JSON_REQUIRED', '请以 JSON 提交请求。');
  try {
    const value = JSON.parse((await readBody(request)).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, 'INVALID_JSON', '请求内容不是有效的 JSON 对象。');
  }
}

export async function createApp({ dataDir = join(root, 'data'), rootDir = root, now = Date.now } = {}) {
  const store = await openStore(dataDir);
  const accounts = createAccounts(store, { now });
  const workgroup = await createWorkgroup(store, dataDir, { now });
  const live = createLiveFeed(accounts);
  const loginAttempts = new Map();
  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      const port = server.address()?.port;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(request.headers.host)) throw new AppError(400, 'INVALID_HOST', '请使用本机服务地址访问。');
      const origin = `http://${request.headers.host}`;
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== origin) throw new AppError(403, 'ORIGIN_MISMATCH', '请求来源与当前工作台不同。');
      const url = new URL(request.url, origin);
      const path = url.pathname;
      if (path.startsWith('/api/') && request.headers.origin && request.headers.origin !== origin) throw new AppError(403, 'ORIGIN_MISMATCH', '请求来源与当前工作台不同。');
      if (path === '/api/health' && request.method === 'GET') return json(response, 200, { ok: true, mode: 'local', network: 'Monad Testnet', chainId: 10143 });
      if (path === '/api/session' && request.method === 'GET') return json(response, 200, { user: accounts.publicUser(accounts.session(request)?.user), providers, mode: 'local' });
      if (['/api/register', '/api/login'].includes(path) && request.method === 'POST') {
        const key = request.socket.remoteAddress;
        const recent = (loginAttempts.get(key) || []).filter(time => now() - time < 60_000);
        if (recent.length >= 20) throw new AppError(429, 'SLOW_DOWN', '登录请求过于频繁，请一分钟后重试。');
        recent.push(now()); loginAttempts.set(key, recent);
        const result = await accounts[path.endsWith('register') ? 'register' : 'login'](await readJSON(request));
        return json(response, path.endsWith('register') ? 201 : 200, { user: result.user }, { 'Set-Cookie': result.cookie });
      }
      const expectedUser = request.headers['x-expected-user'];
      if (path.startsWith('/api/') && expectedUser !== undefined && accounts.session(request)?.user.id !== expectedUser) {
        throw new AppError(409, 'SESSION_CHANGED', '此标签页的账号已切换。请刷新后使用当前账号。');
      }
      if (path === '/api/logout' && request.method === 'POST') return json(response, 200, { ok: true }, { 'Set-Cookie': accounts.logout(request) });
      if (path === '/api/profile' && request.method === 'POST') return json(response, 200, { user: await accounts.profile(request, await readJSON(request)) });
      if (path === '/api/wallet/challenge' && request.method === 'POST') return json(response, 200, accounts.challenge(request, await readJSON(request), origin));
      if (path === '/api/wallet/verify' && request.method === 'POST') {
        const user = await accounts.verify(request, await readJSON(request), origin);
        return json(response, 200, { user, wallet: user.wallet });
      }
      if (path === '/api/wallet' && request.method === 'DELETE') return json(response, 200, { user: await accounts.unlink(request) });
      if (path === '/api/messages' && request.method === 'GET') {
        accounts.requireSession(request);
        return json(response, 200, { messages: workgroup.messages(), scope: 'shared-local-workgroup' });
      }
      if (path === '/api/messages' && request.method === 'POST') {
        const { user } = accounts.requireSession(request);
        const { message, created } = await workgroup.post(user, await readJSON(request));
        if (created) live.broadcast('message', { message });
        return json(response, created ? 201 : 200, { message });
      }
      if (path === '/api/events' && request.method === 'GET') return live.subscribe(request, response);
      if (path === '/api/files' && request.method === 'POST') {
        const { user } = accounts.requireSession(request);
        if (Number(request.headers['content-length']) > MAX_FILE_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', '单个文件不得超过25 MB。');
        const bytes = await readBody(request, MAX_FILE_BYTES);
        return json(response, 201, { file: await workgroup.upload(user, bytes, request.headers['x-file-name']) });
      }
      const fileRoute = path.match(/^\/api\/files\/([a-f0-9-]{36})(\/analyze)?$/);
      if (fileRoute && request.method === 'GET') {
        const { user } = accounts.requireSession(request);
        if (fileRoute[2]) return json(response, 200, { analysis: await workgroup.analyze(fileRoute[1], user.id) });
        const { file, bytes } = await workgroup.readFile(fileRoute[1], user.id);
        const inline = !url.searchParams.has('download') && (file.mime.startsWith('image/') || file.mime === 'text/plain' || file.mime === 'application/pdf');
        response.writeHead(200, {
          'Content-Type': file.mime, 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
          'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'Content-Security-Policy': "sandbox; default-src 'none'"
        });
        response.end(bytes); return;
      }
      if (path.startsWith('/api/auth/')) throw new AppError(503, 'PROVIDER_NOT_CONFIGURED', '这个第三方登录尚未配置开发者应用。当前请使用本地账号；平台图标不代表已认证。');
      if (!path.startsWith('/api/') && await serveStatic(request, response, path, rootDir)) return;
      throw new AppError(404, 'NOT_FOUND', '没有找到这个入口。');
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      const known = error instanceof AppError;
      if (!known) console.error('ArchTrace request failed:', error.message);
      json(response, known ? error.status : 500, { error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : '本地服务暂时无法完成操作，请稍后重试。' } });
    }
  });
  const close = server.close.bind(server);
  server.close = callback => { live.close(); return close(callback); };
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8877);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须为 1–65535。');
  const app = await createApp();
  app.on('error', error => { console.error(`无法启动：${error.message}`); process.exitCode = 1; });
  app.listen(port, '127.0.0.1', () => console.log(`ArchTrace V5 ready: http://127.0.0.1:${port}/`));
}
