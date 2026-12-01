import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const output = resolve(dirname(fileURLToPath(import.meta.url)), '../docs');
const checkout = resolve(output, '../cloud');
const client = join(checkout, 'client');
const { transformSync } = createRequire(join(checkout, 'package.json'))('esbuild');
const read = name => readFileSync(join(client, name), 'utf8').replace(/\r\n/g, '\n');
const dataUrl = (mime, bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
const logo = dataUrl('image/svg+xml', readFileSync(join(client, 'assets/archtrace-mark.svg')));
const font = dataUrl('font/ttf', readFileSync(join(client, 'assets/fonts/Manrope-variable.ttf')));
const environment = dataUrl('image/webp', execFileSync('ffmpeg', [
  '-v', 'error', '-i', join(client, 'assets/prismatic-environment.png'),
  '-c:v', 'libwebp', '-quality', '96', '-compression_level', '6', '-f', 'webp', 'pipe:1',
]));

function replace(source, marker, replacement) {
  if (!source.includes(marker)) throw new Error(`Source marker missing: ${marker.slice(0, 100)}`);
  return source.replaceAll(marker, () => replacement);
}

function replaceSection(source, first, next, replacement) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  if (start < 0 || end < 0) throw new Error(`Source section missing: ${first} → ${next}`);
  return source.slice(0, start) + replacement + '\n' + source.slice(end);
}

let app = read('app.js').replace(/^import .*;\n/gm, '');
app = `
const originalsInMemory = new Map();
async function saveOriginal(id, blob) {
  try {
    await putOriginal(id, blob);
  } catch {
    originalsInMemory.set(id, blob);
  }
}
async function getOriginal(id) {
  if (originalsInMemory.has(id)) return originalsInMemory.get(id);
  try {
    return await readOriginal(id);
  } catch {
    return undefined;
  }
}\n` + app;
app = replaceSection(app, 'function currentAccountHeaders()', 'async function action(', '');
app = replace(app, "`archtrace-v5-rehearsal:${state.user?.id||'guest'}`", "'archtrace-public-preview-v1'");
app = replaceSection(app, 'function requireAccount()', 'function renderIdentity()', `async function enter() {
  await loadProject();
  renderIdentity();
  renderFlow();
  renderMessages();
  $('workspace').hidden = false;
  $('previewLoading').hidden = true;
}`);
app = replace(app, "u?'已登录 · 本地演练':'访客 · 本地演练'", "'公开预览 · 访客'");
app = replace(app, "u?'消息和附件发送后，所有注册成员可见。':'访客可体验。登录后可向全体注册成员发言。'", "'讨论仅在本次页面可见。演练原件可在接力步骤中选择。'");
app = replace(app, 'attachments.map(f=>fileCard(f)).join(\'\')', "''");
app = replace(app, "$('messageList').querySelectorAll('[data-file]').forEach(b=>b.onclick=()=>showAttachment(b.dataset.file));", '');
app = replaceSection(app, 'function fileCard(', 'function renderComposer()', '');
app = replaceSection(app, 'async function upload(', 'async function copy(', '');
app = replace(app, "root.querySelectorAll('[data-provider]').forEach(b=>b.onclick=()=>showProvider(b.dataset.provider));", '');
app = replaceSection(app, '   if(!blob&&state.user){', '   if(!blob)throw Error(', '');
app = replaceSection(app, '<div class="action-row"><button id="bindWallet"', 'function showProof()', `
<div class="notice">公开预览提供身份机制、示例角色和本机演练。账号登录和钱包绑定需在线工作室。</div>\u0060);
}`);
app = replace(app, '<button data-open="chain" class="primary">用一笔真实交易核对 ↗</button><button data-open="trust">查看身份四层</button><a class="outline" href="/classic/" target="_blank" rel="noopener">打开原版共建工作台 ↗</a>', '<button data-open="chain" class="primary">查看链上核验方式 ↗</button><button data-open="trust">查看身份四层</button>');
app = replaceSection(app, 'function showChain()', 'function showAddStep()', `function showChain() {
  openDrawer('chain', 'MONAD / CHAIN VERIFICATION', \u0060<h2>链上核验</h2>
    <p>完整工作室可在 Monad Testnet 读取合约中的工程版本、角色权限与交易回执。</p>
    <div class="notice">公开预览演练发生在本机。实时查询和提交交易需在线工作室。</div>
    <div class="explainer-lane"><div><strong>▱</strong>图纸原件</div><div><strong>◈</strong>计算指纹</div><div><strong>⌁</strong>读取链上承诺</div><div><strong>✓</strong>比对版本</div></div>
    <div class="action-row"><button data-open="proof" class="primary">体验本机指纹核对 ↗</button><button data-open="mechanism">查看机制图解</button></div>\u0060);
}`);
app = replaceSection(app, "$('authToggle').onclick", "$('profileButton').onclick", '');
app = replaceSection(app, "$('attachButton').onclick", "$('messageInput').onkeydown", String.raw`
$('emojiButton').onclick = () => {
  $('messageInput').value += ' 👍 ';
  $('messageInput').focus();
};
$('chatForm').onsubmit = event => {
  event.preventDefault();
  const input = $('messageInput');
  const text = input.value.trim();
  if (!text) return;
  state.guestMessages.push({id: 'local-' + (state.guestMessages.length + 1),
    author: {name: '访客 · 本机'}, text, replyTo: state.reply, createdAt: new Date().toISOString()});
  input.value = '';
  state.reply = null;
  renderComposer();
  renderMessages();
  $('chatScroll').scrollTop = $('chatScroll').scrollHeight;
};`);
app = replace(app, 'const uploaded=state.user?await upload(file):null;', '');
app = replace(app, ',id:uploaded?.id', '');
app = replaceSection(app, 'if(window.ethereum?.on)', "window.addEventListener('beforeunload'", '');
const startup = app.indexOf("try {\n  const session = await api('/api/session');");
if (startup < 0) throw new Error('Session bootstrap missing');
app = app.slice(0, startup) + `enter().catch(error => {
  $('previewLoading').textContent = '暂时无法启动预览，请用浏览器重新打开页面。';
  console.error(error);
});`;

const workflow = read('workflow.js').replace(/^export /gm, '').replace(/\bcopy\b/g, 'copyProject');
let files = read('files.js').replace(/^export /gm, '');
files = replace(replace(files, 'function saveOriginal(', 'function putOriginal('), 'function getOriginal(', 'function readOriginal(');
const scripts = [read('vendor/sha256-fallback.js'), read('workflow-engine.js'), transformSync(
  `(() => {\n${workflow}\n${files}\n${app}\n})();`,
  { minify: true, charset: 'utf8', sourcefile: 'preview-app.js' },
).code, `(function () {\n${read('reading-mode.js')}\n})();`];
const css = replace(replace(
  read('styles.css') + '\n' + read('studio-visual.css'),
  '/assets/fonts/Manrope-variable.ttf', font), '/assets/prismatic-environment.png', environment);
let html = read('index.html');
html = replaceSection(html, '<section id="authScreen"', '<section id="workspace"', '<p id="previewLoading" class="toast glass show" role="status">正在载入 ArchTrace 公开预览…</p>');
html = replace(html, 'href="/" class="brand"', 'href="#workspace" class="brand"');
html = replace(html, '/assets/archtrace-mark.svg', logo);
html = replaceSection(html, '<link rel="preload"', '</head>', `<style>\n${css}\n</style>`);
html = replace(html, '<title>ArchTrace · 信任工作室</title>', '<title>ArchTrace · 信任工作室公开预览</title>');
html = replace(html, '<span id="sessionMode">本地演练</span>', '<span id="sessionMode">公开预览 · 访客</span>');
html = replace(html, '绑定我的身份 <span>↗</span>', '查看身份凭据 <span>↗</span>');
html = replace(html, '尚未连接项目合约</p><button data-open="chain" class="outline full">打开链上核验', '实时查询需在线工作室</p><button data-open="chain" class="outline full">查看链上核验方式');
html = replace(html, '<button type="button" id="attachButton" class="icon-button" aria-label="添加照片或文件">＋</button>', '');
html = replaceSection(html, '<input type="file" id="chatFilePicker"', '<input type="file" id="stepFilePicker"', '');
html = replaceSection(html, '<script src="/vendor/sha256-fallback.js"', '</body>', scripts.map(script => `<script>\n${script.replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n'));
html += '\n<!--\n' + read('assets/fonts/OFL-Manrope.txt').replaceAll('-->', '-- >') + '\n-->\n';
const path = join(output, 'index.html');
if (Buffer.byteLength(html) >= 1_000_000) throw new Error('Preview is over 1 MB');
writeFileSync(path, html);
console.log(`${basename(path)}: ${Buffer.byteLength(html)} bytes`);
