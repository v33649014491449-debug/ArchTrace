const endpoint = 'https://api.devnet.solana.com';
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

async function rpc(method, params, signal) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
    signal,
    cache: 'no-store',
    credentials: 'omit',
  });
  if (response.status === 429) throw new Error('公共节点正在限流，请稍后重试。');
  if (!response.ok) throw new Error('公共节点暂时无法响应（HTTP ' + response.status + '）。');
  const data = await response.json();
  if (data.id !== method || data.jsonrpc !== '2.0' || data.error) throw new Error('节点未返回有效的 ' + method + ' 结果。');
  return data.result;
}

export async function readDevnet() {
  const signal = AbortSignal.timeout(9000);
  const genesis = await rpc('getGenesisHash', [], signal);
  if (genesis !== devnetGenesis) throw new Error('节点的创世哈希与 Devnet 不符，已停止读取。');
  const slot = await rpc('getSlot', [{ commitment: 'finalized' }], signal);
  if (!Number.isSafeInteger(slot) || slot < 0) throw new Error('节点返回的时隙编号无效。');
  return { genesis, slot, observedAt: new Date().toISOString(), endpoint };
}
