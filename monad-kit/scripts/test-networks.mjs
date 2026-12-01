import assert from 'node:assert/strict';
import test from 'node:test';
import {networks, readNetwork, confirmWalletContext} from '../web/networks.js';
import {parseWalletLink, componentKey} from '../web/wallet-context.js';

test('wallet bookmarks and studio handoffs retain their own component encoding and reject ambiguous routes', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const old = parseWalletLink('?network=31337&contract='+address);
  assert.equal(old.encoding, 'wallet');
  assert.equal(old.network.id, 31337);
  assert.equal(componentKey(old.scope,old.encoding), '0x064513739d3d8d2c8b359ea9bc30c9f9ad81aed51d23be7301dde9bea907b1a6');
  const linked = parseWalletLink('?network=10143&encoding=studio&scope=%20TREE-17%20&contract='+address);
  assert.equal(linked.contract,address);
  assert.equal(componentKey(linked.scope,linked.encoding), '0x8d0e64ad79ed379c2e62dacca67bc9f3e51a4778de42f137b71a5ebc44c25f20');
  assert.equal(parseWalletLink('').network.id,10143);
  for (const query of [
    '?encoding=studio', '?network=10143&encoding=studio', '?network=10143&scope=TREE-17',
    '?scope=TREE-17&encoding=studio', '?network=31337&scope=TREE-17&encoding=studio',
    '?network=10143&scope=TREE-17&encoding=studio&encoding=wallet',
    '?network=10143&scope=FIRST%0ASECOND&encoding=studio',
    '?network=10143&scope=%FF&encoding=studio',
  ]) assert.throws(() => parseWalletLink(query), undefined, query);
  for (const query of ['?network=foo','?network=143&network=10143','?encoding=other','?scope=%20','?network=143&contract=broken','?contract='+address]) {
    assert.throws(() => parseWalletLink(query));
  }
});

test('wrong-chain RPC cannot read the requested contract; the next matching endpoint can', async () => {
  const selected = networks.find(network => network.id === 10143);
  const visited = [];
  const requests = async (url, method) => {
    if (method === 'eth_chainId') return url === selected.urls[0] ? '0x8f' : '0x279f';
    visited.push([url, method]);
    if (method === 'eth_blockNumber') return '0x12';
    if (method === 'eth_getBlockByNumber') return {number: '0x12', hash: '0x' + '10'.repeat(32)};
    return 'evidence';
  };
  const result = await readNetwork(selected, rpc => rpc('eth_call', []), requests);
  assert.equal(result.value, 'evidence');
  assert.equal(result.block, 18n);
  assert.ok(visited.every(([url]) => url === selected.urls[1]));
});

test('a reorg during the read discards the entire snapshot and retries at one canonical block', async () => {
  const network = networks[0];
  const [oldHash, newHash] = ['ab', 'cd'].map(octet => '0x' + octet.repeat(32));
  const request = async (url, method, params) => {
    if (method === 'eth_chainId') return '0x279f';
    if (method === 'eth_blockNumber') return '0x12';
    const first = url === network.urls[0];
    const hash = first ? oldHash : newHash;
    if (method === 'eth_getBlockByNumber') return {number: '0x12', hash};
    const tag = params.at(-1);
    if (tag?.blockHash !== hash || !tag.requireCanonical) return 'mix from a reused height';
    if (first && method === 'eth_call') throw Error('block no longer canonical');
    return method + ':' + hash;
  };
  const result = await readNetwork(network, async (rpc, tag) => [
    await rpc('eth_getCode', ['0x1234', tag]),
    await rpc('eth_call', [{to: '0x1234'}, tag]),
  ], request);
  assert.deepEqual(result.value, ['eth_getCode:' + newHash, 'eth_call:' + newHash]);
  assert.equal(result.url, network.urls[1]);
  assert.equal(result.blockHash, newHash);
});

test('a mainnet selection or switched account cannot confirm a signing session', async () => {
  const account = '0x0000000000000000000000000000000000000001';
  const local = networks.find(network => network.id === 31337);
  const mainnet = networks.find(network => network.id === 143);
  const wallet = {request: async ({method}) => method === 'eth_chainId' ? '0x7a69' : [account]};
  await confirmWalletContext(wallet, local, account);
  await assert.rejects(confirmWalletContext(wallet, mainnet, account), /只读/);
  await assert.rejects(confirmWalletContext(wallet, networks[0], account), /网络/);
  await assert.rejects(confirmWalletContext(wallet, local, '0x2'), /账户/);
});

test('leaving a network aborts the active fetch and does not contact its backup', async () => {
  const controller = new AbortController();
  const visited = [];
  const request = async (url, method, params, signal) => {
    visited.push(url);
    if (method === 'eth_chainId') return '0x279f';
    // A route change happens while the first endpoint is still serving the response.
    const stopped = signal && new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    });
    controller.abort();
    if (stopped) return stopped;
    throw Error('old endpoint unavailable');
  };
  await assert.rejects(readNetwork(networks[0], undefined, request, controller.signal), {name: 'AbortError'});
  assert.ok(visited.every(url => url === networks[0].urls[0]));
  const before = visited.length;
  await assert.rejects(readNetwork(networks[0], undefined, request, controller.signal), {name: 'AbortError'});
  assert.equal(visited.length, before);
});
