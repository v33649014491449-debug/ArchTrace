import {test} from 'node:test';
import assert from 'node:assert/strict';
import {componentKey, walletPagePath, switchNetwork, wallet} from '../chain.js';

function browserWallet(t, request) {
  globalThis.window = {ethereum: {request}};
  t.after(() => { delete globalThis.window; });
}

test('adding Monad to a wallet must end on Monad before reporting success', async t => {
  let installed = false, chain = '0x1';
  browserWallet(t, async ({method}) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'wallet_addEthereumChain') { installed = true; return null; }
    if (method === 'wallet_switchEthereumChain') {
      if (!installed) throw Object.assign(Error('unknown chain'), {code:4902});
      chain = '0x279f';
      return null;
    }
    throw Error(method);
  });
  await switchNetwork();
  assert.equal(chain, '0x279f');
});

test('a change during wallet connection cannot substitute a different signer', async t => {
  const first = '0x1111111111111111111111111111111111111111';
  const second = '0x2222222222222222222222222222222222222222';
  browserWallet(t, async ({method}) => {
    if (method === 'eth_chainId') return '0x279f';
    if (method === 'eth_requestAccounts') return [first];
    if (method === 'eth_accounts') return [second];
    throw Error(method);
  });
  await assert.rejects(wallet);
});

test('historical studio and shared wallet records use their original component keys', () => {
  assert.equal(componentKey(' TREE-17 '), '0x8d0e64ad79ed379c2e62dacca67bc9f3e51a4778de42f137b71a5ebc44c25f20');
  assert.equal(componentKey(' TREE-17 ', 'wallet'), '0x064513739d3d8d2c8b359ea9bc30c9f9ad81aed51d23be7301dde9bea907b1a6');
  assert.throws(() => componentKey('TREE-17', 'other'));
  assert.throws(() => componentKey(' ', 'wallet'));
});

test('the wallet handoff uses only the current project fields and rejects invalid inputs', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const args = {address, scope: ' 河畔 / A&B ', encoding: 'studio', actor: address};
  const url = new URL(walletPagePath(args), 'http://localhost');
  assert.equal(url.pathname, '/wallet/');
  assert.deepEqual(Object.fromEntries(url.searchParams), {network:'10143', scope:'河畔 / A&B', encoding:'studio', contract:address});
  assert.throws(() => walletPagePath({...args,address:'bad'}), /地址/);
  assert.throws(() => walletPagePath({...args,encoding:'other'}), /规则/);
  const noAddress = new URL(walletPagePath({...args,address:'  ',encoding:'wallet'}), 'http://localhost');
  assert.equal(noAddress.searchParams.has('contract'), false);
  assert.equal(noAddress.searchParams.get('encoding'), 'wallet');
  assert.throws(() => walletPagePath({...args,scope:'x'.repeat(81)}), /编号/);
  assert.throws(() => walletPagePath({...args,scope:'A\nB'}), /编号/);
});
