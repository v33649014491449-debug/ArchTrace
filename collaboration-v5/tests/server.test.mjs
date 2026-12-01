import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep, basename } from 'node:path';
import { Wallet } from 'ethers';
import { createApp } from '../server.mjs';

async function fixture(t, { isolatedFrontend = false, ...options } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'archtrace-v5-test-'));
  const rootDir = isolatedFrontend ? join(dataDir, 'studio') : undefined;
  const server = await createApp({ dataDir, rootDir, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    assert.ok(resolve(dataDir).startsWith(resolve(tmpdir()) + sep) && basename(dataDir).startsWith('archtrace-v5-test-'), 'cleanup stays in this test fixture directory');
    await rm(dataDir, { recursive: true, force: true });
  });
  let cookie = '';
  const request = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(origin + path, {
      method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const raw = (path, init = {}) => fetch(origin + path, { ...init, headers: { Origin: origin, Cookie: cookie, ...init.headers } });
  return { request, raw, origin, server, dataDir, rootDir };
}

test('classic bookmarks open the hosted UI with the studio script policy and serve only browser assets', async t => {
  const { raw, rootDir } = await fixture(t, { isolatedFrontend: true });
  const hosted = resolve(rootDir, '../collaboration-v4/hosted');
  await mkdir(hosted, { recursive: true });
  await writeFile(join(hosted, 'index.html'), '<title>Classic</title>');
  await writeFile(join(hosted, 'workspace.js'), '/* studio client */');
  await writeFile(join(hosted, 'notes.md'), 'developer note');
  const page = await raw('/classic?mobile=1');
  assert.ok(page.url.endsWith('/classic/?mobile=1'));
  assert.equal(await page.text(), '<title>Classic</title>');
  assert.match(page.headers.get('content-security-policy'), /script-src 'self';/);
  assert.equal((await raw('/classic/workspace.js', { method: 'HEAD' })).status, 200);
  assert.equal((await raw('/classic/notes.md')).status, 404);
  assert.equal((await raw('/classic/services/accounts.mjs')).status, 404);
});

test('wallet bookmarks serve the built application and explain how to restore a missing build', async t => {
  const { raw, rootDir } = await fixture(t, { isolatedFrontend: true });
  const dist = resolve(rootDir, '../monad-kit/dist');
  await mkdir(rootDir);
  await writeFile(join(rootDir, 'index.html'), '<h1>Studio</h1>');
  const missing = await raw('/wallet/');
  assert.equal(missing.status, 503);
  assert.match(await missing.text(), /npm run build/);
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), '<script src="/assets/app.js"></script>');
  await writeFile(join(dist, 'assets/app.js'), "console.log('network desk')");
  for (const path of ['/wallet', '/legacy-wallet']) {
    const query = '?network=31337&contract=0x1111111111111111111111111111111111111111';
    const page = await raw(path + query);
    assert.equal(page.status, 200);
    assert.ok(page.url.endsWith(path + '/' + query));
    assert.ok((await page.text()).includes(`"${path}/assets/app.js"`));
    assert.match(page.headers.get('content-security-policy'), /http:\/\/127\.0\.0\.1:8545/);
    assert.equal((await raw(path + '/assets/app.js')).status, 200);
  }
  const studio = await raw('/');
  assert.doesNotMatch(studio.headers.get('content-security-policy'), /:8545/);
});

test('a stale tab cannot submit a message, upload a file or log out under a different account', async t => {
  const { request, raw } = await fixture(t);
  const first = await request('/api/register', { name:'甲', email:'first@example.test', password:'two-accounts-123' });
  const second = await request('/api/register', { name:'乙', email:'second@example.test', password:'two-accounts-123' });
  const headers = { 'Content-Type':'application/json', 'X-Expected-User':first.data.user.id };
  for (const path of ['/api/messages', '/api/files', '/api/logout']) {
    const stale = await raw(path, { method:'POST', headers, body:'{"text":"stale draft"}' });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'SESSION_CHANGED');
  }
  assert.deepEqual((await request('/api/messages')).data.messages, []);
  assert.equal((await request('/api/session')).data.user.id, second.data.user.id);
});

test('the same delivery attempt creates one message even if two requests arrive together', async t => {
  const { request } = await fixture(t);
  await request('/api/register', { name:'源', email:'source@example.test', password:'repeat-test-123' });
  const body = { text:'请复核 R1', clientMessageId:'ca1fd6d9-0033-41c8-82f8-549b08b63d5e' };
  const replies = await Promise.all([request('/api/messages', body), request('/api/messages', body)]);
  assert.equal(replies[0].data.message.id, replies[1].data.message.id);
  assert.equal((await request('/api/messages')).data.messages.length, 1);
  assert.equal((await request('/api/messages', { ...body, text:'这是另一条讨论' })).status, 409);
  await request('/api/register', { name:'许', email:'supervisor@example.test', password:'other-test-123' });
  assert.equal((await request('/api/messages', body)).status, 201);
  assert.equal((await request('/api/messages')).data.messages.length, 2);
});

test('a signed wallet belongs only to its login session and a challenge cannot be replayed', async t => {
  const { request } = await fixture(t);
  const registered = await request('/api/register', { name: '测试设计师', email: 'designer@example.test', password: 'test-passphrase-2026' });
  assert.equal(registered.status, 201);
  assert.match(registered.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(registered.headers.get('set-cookie'), /SameSite=Strict/i);
  const wallet = Wallet.createRandom();
  const wrongChain = await request('/api/wallet/challenge', { address: wallet.address, chainId: 1 });
  assert.equal(wrongChain.status, 400);
  const challenge = await request('/api/wallet/challenge', { address: wallet.address, chainId: 10143 });
  assert.equal(challenge.status, 200);
  assert.match(challenge.data.message, /Chain ID: 10143/);
  const signature = await wallet.signMessage(challenge.data.message);
  const bound = await request('/api/wallet/verify', { message: challenge.data.message, signature });
  assert.equal(bound.status, 200);
  assert.equal(bound.data.user.wallet.address, wallet.address);
  assert.equal(bound.data.user.wallet.proof, 'control-only');
  assert.equal(bound.data.user.organizationVerified, false);
  const replay = await request('/api/wallet/verify', { message: challenge.data.message, signature });
  assert.equal(replay.status, 409);
});

test('wallet challenges expire, reject another signer, and cannot claim a wallet already bound to another account', async t => {
  let clock = Date.parse('2026-11-07T04:00:00Z');
  const { request } = await fixture(t, { now: () => clock });
  const wallet = Wallet.createRandom();
  const otherWallet = Wallet.createRandom();
  await request('/api/register', { name: '设计甲', email: 'wallet-a@example.test', password: 'wallet-test-2026' });
  const expired = await request('/api/wallet/challenge', { address: wallet.address, chainId: 10143 });
  clock += 5 * 60 * 1000 + 1;
  const expiredResult = await request('/api/wallet/verify', { message: expired.data.message, signature: await wallet.signMessage(expired.data.message) });
  assert.equal(expiredResult.status, 400);
  assert.equal(expiredResult.data.error.code, 'CHALLENGE_MISMATCH');
  const wrong = await request('/api/wallet/challenge', { address: wallet.address, chainId: 10143 });
  const wrongResult = await request('/api/wallet/verify', { message: wrong.data.message, signature: await otherWallet.signMessage(wrong.data.message) });
  assert.equal(wrongResult.data.error.code, 'WRONG_SIGNER');
  const valid = await request('/api/wallet/challenge', { address: wallet.address, chainId: 10143 });
  await request('/api/wallet/verify', { message: valid.data.message, signature: await wallet.signMessage(valid.data.message) });
  await request('/api/register', { name: '施工乙', email: 'wallet-b@example.test', password: 'wallet-test-2026' });
  const crossAccount = await request('/api/wallet/verify', { message: valid.data.message, signature: await wallet.signMessage(valid.data.message) });
  assert.equal(crossAccount.status, 409);
  const second = await request('/api/wallet/challenge', { address: wallet.address, chainId: 10143 });
  const collision = await request('/api/wallet/verify', { message: second.data.message, signature: await wallet.signMessage(second.data.message) });
  assert.equal(collision.data.error.code, 'WALLET_IN_USE');
});

test('draft files stay private until their owner posts them, and cross-origin writes are rejected', async t => {
  const { request, raw } = await fixture(t);
  const credentials = { name: '资料甲', email: 'private-a@example.test', password: 'private-test-2026' };
  await request('/api/register', credentials);
  const uploaded = await raw('/api/files', { method: 'POST', headers: { 'X-File-Name': 'draft.txt' }, body: 'private draft' });
  const { file } = await uploaded.json();
  await request('/api/register', { name: '资料乙', email: 'private-b@example.test', password: 'private-test-2026' });
  assert.equal((await raw(`/api/files/${file.id}`)).status, 404);
  assert.equal((await request('/api/messages', { text: '冒用附件', attachmentIds: [file.id] })).status, 403);
  const crossOrigin = await raw('/api/profile', { method: 'POST', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '被改名' }) });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await raw('/data/workgroup.json')).status, 404);
  assert.equal((await raw('/services/accounts.mjs')).status, 404);
  await request('/api/login', credentials);
  assert.equal((await request('/api/messages', { text: '现在分享给本地工作组', attachmentIds: [file.id] })).status, 201);
  await request('/api/login', { email: 'private-b@example.test', password: 'private-test-2026' });
  assert.equal(await (await raw(`/api/files/${file.id}`)).text(), 'private draft');
  const profile = await request('/api/profile', { organization: '自述单位', roleRequested: '建设单位' });
  assert.equal(profile.data.user.organizationVerified, false);
  assert.equal(profile.data.user.roleStatus, 'self-declared');
});

test('chat attachments keep their original bytes and SHA-256 after the server restarts', async t => {
  const { request, raw, origin, server, dataDir } = await fixture(t);
  const credentials = { name: '文件核验员', email: 'files@example.test', password: 'attachment-test-2026' };
  await request('/api/register', credentials);
  const uploaded = await raw('/api/files', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-File-Name': encodeURIComponent('树池-R1.txt') }, body: 'abc' });
  assert.equal(uploaded.status, 201);
  const { file } = await uploaded.json();
  assert.equal(file.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const posted = await request('/api/messages', { text: '请核对这个版本', attachmentIds: [file.id] });
  assert.equal(posted.status, 201);
  assert.equal(posted.data.message.attachments[0].name, '树池-R1.txt');
  const analysis = await request(`/api/files/${file.id}/analyze`);
  assert.equal(analysis.data.analysis.integrity, 'match');
  assert.equal(analysis.data.analysis.text, 'abc');
  const port = Number(new URL(origin).port);
  await new Promise(resolve => server.close(resolve));
  const restored = await createApp({ dataDir });
  await new Promise(resolve => restored.listen(port, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restored.close(resolve)));
  await request('/api/login', credentials);
  const history = await request('/api/messages');
  assert.equal(history.data.messages.length, 1);
  const downloaded = await raw(`/api/files/${file.id}`);
  assert.equal(await downloaded.text(), 'abc');
});

test('another view receives a newly posted message through the live stream', async t => {
  const { request, raw } = await fixture(t);
  await request('/api/register', { name: '监理讨论员', email: 'stream@example.test', password: 'stream-test-2026' });
  const controller = new AbortController();
  const stream = await raw('/api/events', { signal: controller.signal });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    await request('/api/messages', { text: '新版本待复核', attachmentIds: [] });
    let received = '';
    while (!received.includes('新版本待复核')) {
      const { done, value } = await reader.read();
      assert.equal(done, false);
      received += new TextDecoder().decode(value);
    }
    assert.match(received, /event: message/);
  } finally { clearTimeout(timeout); await reader.cancel(); controller.abort(); }
});
