import {getAddress, id, sha256, toUtf8Bytes} from 'ethers';
import {networks} from './networks.js';

export function componentKey(scope, encoding) {
  const name = scope.trim();
  if (!name) throw Error('请填写构件编号');
  if (encoding === 'studio') return id(name);
  if (encoding === 'wallet') return sha256(toUtf8Bytes('ArchTrace/DEMO-PARK-001/' + name));
  throw Error('无法识别构件编号规则');
}

export function parseWalletLink(search) {
  // URLSearchParams replaces invalid UTF-8, which would silently change the component key.
  try { decodeURIComponent(search); } catch { throw Error('链接参数编码有误，请重新打开工作台'); }
  const params = new URLSearchParams(search);
  const fields = ['network','contract','scope','encoding'];
  for (const field of params.keys()) {
    if (!fields.includes(field)) throw Error('链接含有无法识别的项目参数，请核对链接');
    if (params.getAll(field).length > 1) throw Error('链接含有重复的项目参数');
  }
  const chain = params.get('network');
  const network = chain === null ? networks[0] : networks.find(item => String(item.id) === chain);
  if (!network) throw Error('链接指定的网络未受支持');
  const handoff = params.has('scope') || params.has('encoding');
  if (handoff && (chain !== '10143' || !params.has('scope') || !params.has('encoding'))) {
    throw Error('工作室链接需同时指定 Monad 测试网（10143）、构件编号及编号规则');
  }
  const encoding = params.get('encoding') ?? 'wallet';
  const rawScope = params.get('scope') ?? 'TREE-17';
  if (/[\u0000-\u001f\u007f]/u.test(rawScope)) throw Error('链接的构件编号含有控制字符');
  const scope = rawScope.trim();
  if (scope.length > 80) throw Error('链接的构件编号超过 80 个字符');
  componentKey(scope,encoding);
  let contract = '';
  if (params.has('contract')) {
    const address = params.get('contract');
    if (!chain || !/^0x[\da-f]{40}$/i.test(address)) throw Error('链接缺少对应网络或有效的合约地址');
    try { contract = getAddress(address); } catch { throw Error('链接中的合约地址校验和有误'); }
  }
  return {network,contract,scope,encoding,handoff};
}
