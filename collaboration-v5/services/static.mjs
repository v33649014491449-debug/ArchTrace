import { readFile } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';

const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8'
};

export async function serveStatic(request, response, pathname, root) {
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  let path;
  try { path = decodeURIComponent(pathname); } catch { return false; }
  if (path.includes('\\') || path.includes('\0') || path.split('/').some(part => part.startsWith('.'))) return false;
  if (['/legacy-wallet', '/wallet', '/classic'].includes(path)) {
    const query = new URL(request.url, 'http://localhost').search;
    response.writeHead(302, { Location: path + '/' + query }); response.end(); return true;
  }
  const walletPrefix = ['/wallet/', '/legacy-wallet/'].find(prefix => path.startsWith(prefix));
  const classic = path.startsWith('/classic/');
  const directory = classic ? resolve(root, '../collaboration-v4/hosted')
    : walletPrefix ? resolve(root, '../monad-kit/dist') : root;
  const prefix = classic ? '/classic/' : walletPrefix || '/';
  let rel = path.slice(prefix.length);
  if (!rel) rel = 'index.html';
  if (classic && !/^[\w-]+\.(?:html|js|css)$/.test(rel)) return false;
  const extension = extname(rel).toLowerCase();
  const inPublicDirectory = /^(assets|vendor|samples|docs)\//.test(rel);
  const rootFrontend = (!rel.includes('/') && ['.html', '.js', '.cjs', '.css'].includes(extension)) || rel === 'abi.json';
  if (!mimeTypes[extension] || (!walletPrefix && !inPublicDirectory && !rootFrontend)) return false;
  if (rel.includes('server.') || /(^|\/)(services|tests|data|node_modules)(\/|$)/.test(rel)) return false;
  const filename = resolve(directory, rel);
  const containment = relative(directory, filename);
  if (containment === '..' || containment.startsWith('..' + sep)) return false;
  let content;
  try { content = await readFile(filename); } catch (error) {
    if (error.code === 'ENOENT' && walletPrefix && ['index.html', 'solana.html'].includes(rel)) {
      response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      const recovery = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>准备网络工作台 · ArchTrace</title><main><h1>还需要构建网络工作台</h1><p>在完整项目的 monad-kit 目录依次运行以下两条命令，成功后刷新本页。</p><pre>npm ci\nnpm run build</pre><a href="/">返回信任工作室</a></main></html>';
      response.end(request.method === 'HEAD' ? undefined : recovery);
      return true;
    }
    if (['ENOENT', 'EISDIR'].includes(error.code)) return false;
    throw error;
  }
  // Older Vite builds used root asset paths; both bookmarked roots still serve them.
  if (walletPrefix && extension === '.html') content = Buffer.from(content.toString('utf8').replaceAll('"/assets/', '"' + walletPrefix + 'assets/'));
  const localRPC = walletPrefix ? ' http://127.0.0.1:8545 http://localhost:8545' : '';
  response.writeHead(200, {
    'Content-Type': mimeTypes[extension], 'Content-Length': content.length, 'Cache-Control': 'no-cache',
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; connect-src 'self' https: wss:${localRPC}; font-src 'self'; media-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`
  });
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}
