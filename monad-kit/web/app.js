import {BrowserProvider, Contract, Interface, getAddress, isAddress, keccak256, sha256, toUtf8Bytes} from 'ethers';
import abi from './abi.json';
import runtime from './runtime.json';
import sampleR1 from '../samples/TREE-17-R1.txt?url';
import sampleR2 from '../samples/TREE-17-R2.txt?url';
import {networks, readNetwork, switchWalletNetwork, confirmWalletContext} from './networks.js';
import {parseWalletLink, componentKey} from './wallet-context.js';

const $ = id => document.getElementById(id);
const iface = new Interface(abi);
const roles = {1: '设计', 2: '建设', 4: '监理', 8: '施工'};
const roleActions = {propose: 1, submitEvidence: 8, approve: 15, reject: 15, publish: 2, inspect: 4, accept: 2, raiseDispute: 6, resolveDispute: 6};
const hexAddress = value => /^0x[0-9a-f]{40}$/i.test(value) && isAddress(value);
let initial, linkError = '';
try { initial = parseWalletLink(location.search); }
catch (error) { linkError = error.message; }
let network = initial?.network || networks[0];
let version = 0;
let session;
let pending;
let readyFile;
const addresses = new Map();

$('sampleR1').href = sampleR1;
$('sampleR2').href = sampleR2;
for (const item of networks) $('network').add(new Option(item.name + ' / ' + item.id, String(item.id)));
if (initial?.contract) addresses.set(network.id, initial.contract);
if (initial) $('scope').value = initial.scope;

function encodingForNetwork() {
  return initial?.network.id === network.id ? initial.encoding : 'wallet';
}

function scope() {
  return componentKey($('scope').value, encodingForNetwork());
}
function diffHash() {
  if (!$('diff').value.trim()) throw Error('请填写变更或争议说明');
  return sha256(toUtf8Bytes($('diff').value));
}
function number(id) {
  const raw = $(id).value, value = Number(raw);
  if (!raw || !Number.isSafeInteger(value) || value < Number($(id).min)) throw Error('请核对版本或记录 ID');
  return value;
}
function fileHash() {
  if (!readyFile || readyFile.file !== $('file').files[0]) throw Error('请选取原件并等待摘要计算完成');
  return readyFile.digest;
}
function address() {
  const value = $('address').value.trim();
  if (!hexAddress(value)) throw Error('请填写所选网络的项目合约地址');
  return getAddress(value);
}
function checkCode(code) {
  if (code === '0x') throw Error('此地址在该链上没有合约代码');
  if (keccak256(code) !== runtime.keccak256) throw Error('该地址不是当前编译版本的建迹合约，请核对部署清单');
}
function log(message, chain = network, hash = '') {
  const row = document.createElement('div');
  row.className = 'entry';
  row.textContent = new Date().toLocaleTimeString() + ' · ' + chain.name + ' · ' + message + ' ';
  if (hash && chain.explorer) {
    const link = document.createElement('a');
    link.href = chain.explorer + '/tx/' + hash;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = hash;
    row.append(link);
  } else if (hash) row.append(hash);
  if (!$('log').childElementCount) $('log').textContent = '';
  $('log').prepend(row);
}
function status(message, error = false) {
  $('feedback').hidden = !message;
  $('feedback').classList.toggle('error', error);
  $('feedback').textContent = message;
}

const operations = {
  propose: () => [scope(), number('revision'), fileHash(), diffHash(), number('risk')],
  submitEvidence: () => [scope(), number('revision'), fileHash()],
  approve: () => [number('proposal')], reject: () => [number('proposal')], publish: () => [number('proposal')],
  inspect: () => [number('evidence')], accept: () => [number('evidence')],
  raiseDispute: () => [scope(), diffHash()], resolveDispute: () => [scope()],
};
function refreshControls() {
  const locked = Boolean(pending) || Boolean(linkError);
  for (const field of document.querySelectorAll('button,input,select,textarea')) {
    if (field.id !== 'network') field.disabled = locked;
  }
  $('connect').disabled = locked || !network.writable;
  for (const id of Object.keys(operations)) $(id).disabled = locked || !(session?.role & roleActions[id]) || !network.writable;
}
function invalidate() {
  version++;
  pending?.controller.abort();
  pending = undefined;
  session = undefined;
  refreshControls();
}
function clearRecord() {
  $('proposal').value = '';
  $('evidence').value = '';
  $('revision').value = '0';
  $('state').textContent = '填写合约地址后可读取，无需钱包。';
  $('target').textContent = '签名前会核对记录所属构件和版本。';
  $('verification').textContent = '';
}
function selectNetwork(item) {
  invalidate();
  network = item;
  $('network').value = String(item.id);
  $('address').value = addresses.get(item.id) || '';
  $('networkBadge').textContent = item.name + ' / ' + item.id;
  $('networkInfo').textContent = item.description;
  if (initial?.handoff && initial.network.id === item.id) {
    const rule = initial.encoding === 'studio' ? '原工作室 · Keccak-256' : '多网络钱包 · 项目内 SHA-256';
    $('networkInfo').textContent += ' 已带入工作室表单，当前编号规则为「' + rule + '」。';
  }
  $('samples').hidden = item.id !== 31337;
  $('rpcState').textContent = '尚未检测 · ' + item.urls.length + ' 个节点';
  $('account').textContent = item.writable ? '连接钱包后，按本合约角色开放签审。' : '此网络仅供读取，签审操作已关闭。';
  clearRecord();
  status('');
  refreshControls();
}
$('network').onchange = () => {
  linkError = '';
  addresses.set(network.id, $('address').value.trim());
  selectNetwork(networks.find(item => item.id === Number($('network').value)));
};
$('address').oninput = () => {
  invalidate();
  clearRecord();
  status('');
  $('account').textContent = network.writable ? '地址已修改，请重新连接。' : '只读网络';
};
$('scope').oninput = () => { clearRecord(); status(''); };

function assertCurrent(context) {
  if (context.version !== version) throw Error('操作对象已变更');
}
function action(label, task) {
  return async () => {
    if (pending || linkError) return;
    const context = {network, version, controller: new AbortController()};
    pending = context;
    refreshControls();
    status(label + '…');
    try {
      await task(context);
      if (pending === context) status('');
    } catch (error) {
      if (pending === context) {
        const reason = error.revert?.name || error.shortMessage || error.message;
        status(label + '未完成 · ' + reason, true);
        log(label + '未完成 · ' + reason, context.network);
      }
    } finally {
      if (pending === context) { pending = undefined; refreshControls(); }
    }
  };
}

function showNode(result) {
  $('rpcState').textContent = '区块 ' + result.block.toLocaleString('en-US') + ' · ' + new URL(result.url).host;
}
$('probe').onclick = action('检测节点', async ctx => {
  $('rpcState').textContent = '检测中…';
  try {
    const result = await readNetwork(ctx.network, undefined, undefined, ctx.controller.signal);
    assertCurrent(ctx);
    showNode(result);
    log('已核对链 ID 与区块高度 ' + result.block);
  } catch (error) {
    if (ctx.version === version) $('rpcState').textContent = '节点未能返回有效区块，可重新检测';
    throw error;
  }
});

async function readState(ctx) {
  const target = address(), key = scope();
  const result = await readNetwork(ctx.network, async (rpc, block) => {
    checkCode(await rpc('eth_getCode', [target, block]));
    const call = async method => {
      const data = iface.encodeFunctionData(method, [key]);
      return iface.decodeFunctionResult(method, await rpc('eth_call', [{to: target, data}, block]));
    };
    const [component, [disputed], [latest]] = await Promise.all([call('components'), call('disputed'), call('latestEvidence')]);
    return {component, disputed, latest};
  }, undefined, ctx.controller.signal);
  assertCurrent(ctx);
  showNode(result);
  const {component, disputed, latest} = result.value;
  $('state').textContent = '区块 ' + result.block + ' · R' + component.revision + (disputed ? ' · 争议冻结' : ' · 可审理') +
    '\n图纸摘要 ' + component.contentHash + '\n最近证据 ID ' + latest;
  $('revision').value = String(component.revision);
  return component;
}
$('read').onclick = action('读取构件', readState);
$('verifyFile').onclick = action('核对原件', async ctx => {
  $('verification').textContent = '';
  const digest = fileHash();
  const component = await readState(ctx);
  assertCurrent(ctx);
  $('verification').textContent = component.revision === 0n ? '该构件尚未发布图纸。' :
    component.contentHash === digest ? '原件与链上 R' + component.revision + ' 的图纸摘要一致。' :
    '原件与当前 R' + component.revision + ' 的图纸摘要不同，请核对所选版本或文件。';
});

$('file').onchange = async () => {
  const file = $('file').files[0];
  readyFile = undefined;
  $('hash').value = '';
  $('verification').textContent = '';
  if (!file) return;
  try {
    if (file.size > 25 * 1024 * 1024) throw Error('请选择 25 MiB 以内的文件');
    const digest = sha256(new Uint8Array(await file.arrayBuffer()));
    if ($('file').files[0] !== file) return;
    readyFile = {file, digest};
    $('hash').value = digest;
  } catch (error) { if ($('file').files[0] === file) $('verification').textContent = error.message; }
};

const wallet = window.ethereum;
let connecting;
$('connect').onclick = action('连接钱包', async ctx => {
  const target = address();
  if (!wallet?.request) throw Error('请用支持 EVM 的钱包浏览器或浏览器扩展连接，读取构件无需钱包');
  // The wallet may emit its normal account/chain events while showing its connect prompt.
  session = undefined;
  $('account').textContent = '等待钱包连接…';
  connecting = ctx;
  try {
    await switchWalletNetwork(wallet, ctx.network);
    assertCurrent(ctx);
    const [account] = await wallet.request({method: 'eth_requestAccounts'});
    if (!account) throw Error('钱包未提供账户');
    assertCurrent(ctx);
    const provider = new BrowserProvider(wallet, ctx.network.id);
    const signer = await provider.getSigner(account);
    const contract = new Contract(target, abi, signer);
    checkCode(await provider.getCode(target));
    const role = Number(await contract.role(account));
    await confirmWalletContext(wallet, ctx.network, account);
    assertCurrent(ctx);
    session = {account, contract, role, target};
    $('account').textContent = account + ' · ' + (roles[role] || '只读访客');
    log('已核对合约代码与角色：' + (roles[role] || '只读访客'));
  } finally {
    if (connecting === ctx) connecting = undefined;
    if (ctx.version === version && !session) $('account').textContent = '尚未连接，可以重新连接钱包。';
  }
});
function walletChanged() {
  if (connecting && pending === connecting) return;
  if (!session) return;
  invalidate();
  status('');
  $('account').textContent = '钱包已变更，请重新连接。';
}
wallet?.on?.('chainChanged', walletChanged);
wallet?.on?.('accountsChanged', walletChanged);
wallet?.on?.('disconnect', walletChanged);

async function checkTarget(contract, name, id) {
  let info;
  if (['approve', 'reject', 'publish'].includes(name)) {
    const c = await contract.changes(id);
    if (c.status === 0n) throw Error('提案不存在');
    info = {proposalId: id, scope: c.scope, baseRevision: Number(c.baseRevision), contentHash: c.contentHash,
      diffHash: c.diffHash, required: Number(c.required), approvals: Number(c.approvals)};
  } else if (['inspect', 'accept'].includes(name)) {
    const e = await contract.evidence(id);
    if (e.revision === 0n) throw Error('证据不存在');
    info = {evidenceId: id, scope: e.scope, revision: Number(e.revision), evidenceHash: e.evidenceHash, inspected: e.inspected, accepted: e.accepted};
  }
  if (info && info.scope !== scope()) throw Error('该记录属于其他构件，请核对编号和 ID');
  return info;
}
for (const [name, args] of Object.entries(operations)) {
  $(name).onclick = action($(name).textContent, async ctx => {
    const binding = session;
    if (!binding?.role || !ctx.network.writable || binding.target !== address()) throw Error('请先在所选网络连接责任人钱包');
    const {contract, account} = binding, values = args();
    await confirmWalletContext(wallet, ctx.network, account);
    assertCurrent(ctx);
    const info = await checkTarget(contract, name, values[0]);
    assertCurrent(ctx);
    if (info) $('target').textContent = JSON.stringify(info, null, 2);
    const overrides = {chainId: ctx.network.id, from: account};
    await contract[name].staticCall(...values);
    await confirmWalletContext(wallet, ctx.network, account);
    assertCurrent(ctx);
    log(name + ' 预检通过，等待钱包确认', ctx.network);
    const tx = await contract[name](...values, overrides);
    log(name + ' 已广播，等待回执', ctx.network, tx.hash);
    let receipt;
    try { receipt = await tx.wait(ctx.network.id === 31337 ? 1 : 2, 90000); }
    catch (error) {
      log(name + ' 钱包回执查询结束：' + (error.shortMessage || error.message), ctx.network, tx.hash);
      throw error;
    }
    if (!receipt || receipt.status !== 1) throw Error('交易回执未确认成功，请查看交易记录');
    log(name + ' 已确认 · 区块 ' + receipt.blockNumber, ctx.network, receipt.hash);
    assertCurrent(ctx);
    for (const entry of receipt.logs) {
      if (entry.address.toLowerCase() !== binding.target.toLowerCase()) continue;
      const event = iface.parseLog(entry);
      if (event?.name === 'Proposed') $('proposal').value = String(event.args.id);
      if (event?.name === 'Submitted') $('evidence').value = String(event.args.id);
    }
    try { await readState(ctx); } catch (error) {
      assertCurrent(ctx);
      $('state').textContent = '交易已确认，构件状态刷新失败，请再次读取。';
      log('交易后独立读取失败：' + error.message, ctx.network);
    }
  });
}
selectNetwork(network);
if (linkError) {
  $('network').add(new Option('请选择网络', '', true, true), 0);
  $('network').options[0].disabled = true;
  $('networkBadge').textContent = '链接待核对';
  $('networkInfo').textContent = '重新选择网络后可手动填写项目，或从工作室重新打开。';
  $('scope').value = '';
  status(linkError,true);
}
