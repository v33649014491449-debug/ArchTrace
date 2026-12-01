import { identity, getSession } from './identity.mjs';
import { workgroup } from './workgroup.mjs';

function problem(status, code, message) {
  return Response.json({error: {code, message}}, {status});
}

async function api(request, env, url) {
  const origin = request.headers.get('Origin');
  const writing = !['GET', 'HEAD'].includes(request.method);
  if ((writing || origin) && origin !== url.origin) {
    return problem(403, 'ORIGIN_MISMATCH', '请在当前工作室页面操作。');
  }
  if (url.pathname === '/api/health' && request.method === 'GET') {
    return Response.json({ok:true, mode:'cloud', network:'Monad Testnet', chainId:10143});
  }
  const expected = request.headers.get('X-Expected-User');
  if (expected !== null && (await getSession(request, env))?.id !== expected) {
    return problem(409, 'SESSION_CHANGED', '这个标签页的账号已经切换，请刷新。');
  }
  const account = await identity(request, env, url);
  if (account) return account;
  if (url.pathname.startsWith('/api/auth/')) {
    return problem(503, 'PROVIDER_NOT_CONFIGURED', '请使用邮箱和密码登录此工作室。');
  }
  if (/^\/api\/(messages|events|files)(\/|$)/.test(url.pathname)) {
    const user = await getSession(request, env);
    if (!user) return problem(401, 'SIGN_IN_REQUIRED', '请先登录工作账号。');
    const result = await workgroup(request, env, url, user);
    if (result) return result;
  }
  return problem(404, 'NOT_FOUND', '没有找到这个入口。');
}

async function dispatch(request, env, url) {
  if (url.pathname.startsWith('/api/')) return api(request, env, url);
  if (!['GET', 'HEAD'].includes(request.method)) return problem(405, 'METHOD_NOT_ALLOWED', '此入口仅供查阅。');
  if (url.pathname === '/legacy-wallet' || url.pathname.startsWith('/legacy-wallet/')) {
    url.pathname = url.pathname.replace('/legacy-wallet', '/wallet') || '/wallet/';
    return Response.redirect(url.href, 307);
  }
  if (['/classic', '/wallet'].includes(url.pathname)) {
    url.pathname += '/';
    return Response.redirect(url.href, 307);
  }
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let result;
    try {
      result = await dispatch(request, env, url);
    } catch (error) {
      const known = Number.isInteger(error.status) && error.status >= 400 && error.status < 600;
      if (!known) console.error('Request failed', request.method, url.pathname.split('/').slice(0, 3).join('/'), error.name);
      result = known
        ? problem(error.status, error.code || 'REQUEST_FAILED', error.message)
        : problem(500, 'INTERNAL_ERROR', '服务暂时无法完成操作，请稍后重试。');
    }
    const response = new Response(result.body, result);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'same-origin');
    if (url.pathname.startsWith('/api/')) response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
};
