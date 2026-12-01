// Optional cross-app regression. Build both apps and set PLAYWRIGHT_MODULE if Playwright is not installed here.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {basename, join, resolve, sep} from 'node:path';
import {test} from 'node:test';
import {Interface, Wallet, ZeroHash} from 'ethers';
import {createApp} from '../../collaboration-v5/server.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const contract = '0x1111111111111111111111111111111111111111';
const account = '0x2222222222222222222222222222222222222222';
const artifact = JSON.parse(await readFile(new URL('../artifacts/contracts/ArchTrace.sol/ArchTrace.json', import.meta.url)));
const iface = new Interface(artifact.abi);
const keys = {
  studio: '0x8d0e64ad79ed379c2e62dacca67bc9f3e51a4778de42f137b71a5ebc44c25f20',
  wallet: '0x064513739d3d8d2c8b359ea9bc30c9f9ad81aed51d23be7301dde9bea907b1a6',
};

async function openFixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'archtrace-wallet-handoff-'));
  const server = await createApp({dataDir});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  t.after(async () => {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.ok(resolve(dataDir).startsWith(resolve(tmpdir()) + sep) && basename(dataDir).startsWith('archtrace-wallet-handoff-'));
    await rm(dataDir, {recursive:true, force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined,headless:true});
  const context = await browser.newContext();
  return {context,base};
}

test('the current studio form opens the same component for read and explicit wallet action', async t => {
  const {context,base} = await openFixture(t);
  const requests = [], reads = [], transactions = [], errors = [];
  context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
  await context.exposeBinding('testWalletRequest', async (_, {method, params}) => {
    requests.push(method);
    switch (method) {
      case 'eth_chainId': return '0x279f';
      case 'eth_accounts':
      case 'eth_requestAccounts': return [account];
      case 'eth_getCode': return artifact.deployedBytecode;
      case 'eth_blockNumber': return '0x1';
      case 'eth_estimateGas': return '0x20000';
      case 'eth_call': {
        const call = iface.parseTransaction(params[0]);
        assert.ok(['role','resolveDispute'].includes(call.name), call.name);
        return iface.encodeFunctionResult(call.name, call.name === 'role' ? [2] : []);
      }
      case 'eth_sendTransaction':
        transactions.push(params[0]);
        throw Error('Test wallet refuses broadcast');
      default: throw Error('Unexpected wallet request ' + method);
    }
  });
  await context.addInitScript(() => {
    window.ethereum = {request: value => window.testWalletRequest(value), on() {}};
  });
  await context.route('https://testnet-rpc.monad.xyz/**', async route => {
    const {method,id,params} = route.request().postDataJSON();
    let result;
    if (method === 'eth_chainId') result = '0x279f';
    else if (method === 'eth_getBlockByNumber') result = {number:'0x1',hash:ZeroHash};
    else if (method === 'eth_getCode') result = artifact.deployedBytecode;
    else {
      assert.equal(method,'eth_call');
      const call = iface.parseTransaction(params[0]);
      reads.push({to:params[0].to,key:call.args[0]});
      const values = {components:[4,ZeroHash],disputed:[false],latestEvidence:[0]};
      result = iface.encodeFunctionResult(call.name,values[call.name]);
    }
    await route.fulfill({json:{jsonrpc:'2.0',id,result}});
  });
  const studio = await context.newPage();
  await studio.goto(base);
  await studio.locator('#guestButton').click();
  await studio.locator('[data-open="chain"]:visible').first().click();
  const form = studio.locator('#chainConfig');
  const link = studio.getByText('打开多网络工作台');
  await form.locator('[name=scope]').fill(' 河畔 / A&B ');
  const query = new URL(await link.getAttribute('href'),base).searchParams;
  assert.equal(query.get('scope'),'河畔 / A&B');
  assert.equal(query.has('contract'),false);
  await form.locator('[name=address]').fill('bad');
  assert.equal(await link.getAttribute('href'),null);
  await form.locator('[name=address]').fill(contract);
  await form.locator('[name=scope]').fill(' TREE-17 ');

  for (const [encoding, key] of Object.entries(keys)) {
    await form.locator('[name=encoding]').selectOption(encoding);
    const pending = context.waitForEvent('page');
    await link.click();
    const wallet = await pending;
    await wallet.waitForLoadState();
    assert.equal(await wallet.locator('#network').inputValue(),'10143');
    assert.equal(await wallet.locator('#address').inputValue(),contract);
    assert.equal(await wallet.locator('#scope').inputValue(),'TREE-17');
    assert.deepEqual(requests,[]);
    assert.equal(await wallet.locator('#resolveDispute').isDisabled(),true);
    await wallet.locator('#read').click();
    await wallet.waitForFunction(() => !document.querySelector('#read').disabled);
    assert.match(await wallet.locator('#state').textContent(),/R4/,await wallet.locator('#feedback').textContent());
    assert.deepEqual(reads.splice(0),Array(3).fill({to:contract,key}));
    assert.deepEqual(requests,[]);
    await wallet.locator('#connect').click();
    await wallet.waitForFunction(() => !document.querySelector('#connect').disabled);
    assert.equal(await wallet.locator('#resolveDispute').isDisabled(),false,await wallet.locator('#feedback').textContent());
    await wallet.getByText('争议处理',{exact:true}).click();
    await wallet.locator('#resolveDispute').click();
    await wallet.waitForFunction(() => document.querySelector('#feedback').textContent.includes('未完成'));
    assert.equal(transactions.length,1,await wallet.locator('#feedback').textContent());
    const [tx] = transactions.splice(0);
    assert.equal(tx.to,contract);
    assert.equal(iface.parseTransaction(tx).args[0],key);
    requests.length = 0;
    await wallet.locator('#network').selectOption('31337');
    assert.equal(await wallet.locator('#address').inputValue(),'');
    await wallet.close();
  }
  const invalid = await context.newPage();
  await invalid.goto(base + '/wallet/?network=10143&encoding=studio');
  assert.match(await invalid.locator('#feedback').textContent(),/构件编号/);
  assert.equal(await invalid.locator('#connect').isDisabled(),true);
  assert.equal(await invalid.locator('#read').isDisabled(),true);
  await invalid.locator('#network').selectOption('31337');
  assert.equal(await invalid.locator('#address').inputValue(),'');
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
});

test('studio requests no transaction when another tab changes the bound account before or during preflight', async t => {
  const {context,base} = await openFixture(t);
  const other = await context.newPage();
  await other.goto(base + '/api/health');
  const post = (path, body) => other.evaluate(async ({path,body}) => {
    const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if (!response.ok) throw Error('Session fixture failed ' + response.status);
    return response.json();
  },{path,body});
  const alice = {name:'甲',email:'alice@example.test',password:'handoff-test-alice'};
  const bob = {name:'乙',email:'bob@example.test',password:'handoff-test-bob'};
  await post('/api/register',alice);
  const signer = Wallet.createRandom();
  const bind = async () => {
    const {message} = await post('/api/wallet/challenge',{address:signer.address,chainId:10143});
    await post('/api/wallet/verify',{message,signature:await signer.signMessage(message)});
  };
  await bind();
  let duringPreflight;
  const requests = [];
  await context.exposeBinding('studioWalletRequest', async (_,{method,params}) => {
    requests.push(method);
    switch (method) {
      case 'eth_chainId': return '0x279f';
      case 'eth_requestAccounts':
      case 'eth_accounts': return [signer.address];
      case 'eth_getCode': return artifact.deployedBytecode;
      case 'eth_call':
        assert.equal(iface.parseTransaction(params[0]).name,'propose');
        await duringPreflight?.();
        return iface.encodeFunctionResult('propose',[1]);
      case 'eth_blockNumber': return '0x1';
      case 'eth_estimateGas': return '0x20000';
      case 'eth_sendTransaction': throw Error('Test wallet refuses broadcast');
      default: throw Error('Unexpected studio wallet request ' + method);
    }
  });
  await context.addInitScript(() => {window.ethereum = {request:value => window.studioWalletRequest(value), on(){}};});
  const studio = await context.newPage();
  await studio.goto(base);
  await studio.locator('[data-open="chain"]:visible').first().click();
  await studio.locator('#chainConfig [name=address]').fill(contract);
  await studio.getByText('发起真实项目操作（需要已绑定的钱包）',{exact:true}).click();
  await studio.locator('#chainFile').setInputFiles({name:'revision.txt',mimeType:'text/plain',buffer:Buffer.from('revision')});
  const submit = async () => {
    await studio.locator('#chainActionForm button').click();
    await studio.waitForFunction(() => !document.querySelector('#chainActionForm button').disabled);
    return studio.locator('#chainError').textContent();
  };
  await post('/api/register',bob);
  assert.match(await submit(),/账号或绑定钱包已变更/);
  assert.deepEqual(requests,[]);
  await post('/api/login',alice);
  duringPreflight = () => post('/api/login',bob);
  assert.match(await submit(),/账号或绑定钱包已变更/);
  assert.ok(requests.includes('eth_call'));
  assert.ok(!requests.includes('eth_sendTransaction'));
  await post('/api/login',alice);
  requests.length = 0;
  duringPreflight = () => studio.route('**/api/session',route => route.abort());
  assert.match(await submit(),/未能核对登录账号/);
  assert.ok(requests.includes('eth_call'));
  assert.ok(!requests.includes('eth_sendTransaction'));
  await studio.unroute('**/api/session');
  requests.length = 0;
  duringPreflight = () => other.evaluate(async () => {
    const response = await fetch('/api/wallet',{method:'DELETE'});
    if (!response.ok) throw Error('Unlink failed ' + response.status);
  });
  assert.match(await submit(),/账号或绑定钱包已变更/);
  assert.ok(requests.includes('eth_call'));
  assert.ok(!requests.includes('eth_sendTransaction'));
  await bind();
  duringPreflight = undefined;
  requests.length = 0;
  await submit();
  assert.ok(requests.includes('eth_sendTransaction'));
});
