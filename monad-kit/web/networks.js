export const networks = [
  {id: 10143, name: 'Monad Testnet', symbol: 'MON', writable: true,
    urls: ['https://testnet-rpc.monad.xyz', 'https://rpc-testnet.monadinfra.com'],
    explorer: 'https://testnet.monadscan.com', description: '工程签审使用测试 MON。填写这个测试网部署的项目合约。'},
  {id: 31337, name: '本地 Hardhat', symbol: 'ETH', writable: true,
    urls: ['http://127.0.0.1:8545'], explorer: '',
    description: '在本机运行 npm run local:demo，使用终端给出的合约地址。'},
  {id: 11155111, name: 'Ethereum Sepolia', symbol: 'ETH', writable: false,
    urls: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://11155111.rpc.thirdweb.com'],
    explorer: 'https://sepolia.etherscan.io', description: '对照以太坊测试网的区块高度。若此链已有本版建迹合约，也可读取构件。'},
  {id: 143, name: 'Monad Mainnet', symbol: 'MON', writable: false,
    urls: ['https://rpc.monad.xyz', 'https://rpc1.monad.xyz'],
    explorer: 'https://monadscan.com', description: '浏览主网区块高度，或核对本链已有合约与文件。此模式只读。'},
];

let requestId = 0;
export async function requestRpc(url, method, params = [], signal) {
  const id = ++requestId;
  const timeout = AbortSignal.timeout(6500);
  const response = await fetch(url, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  const body = await response.json();
  if (body.id !== id || body.jsonrpc !== '2.0') throw Error('RPC 响应编号不符');
  if (body.error) throw Error(body.error.message || 'RPC 错误');
  if (body.result == null) throw Error('RPC 未返回结果');
  return body.result;
}

function quantity(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-f]+$/i.test(hex)) throw Error('RPC 数值格式不正确');
  return BigInt(hex);
}

// Each candidate must identify its chain before it can supply any application data.
export async function readNetwork(network, read, request = requestRpc, signal) {
  const errors = [];
  for (const url of network.urls) {
    signal?.throwIfAborted();
    try {
      const rpc = (method, params = []) => request(url, method, params, signal);
      if (quantity(await rpc('eth_chainId')) !== BigInt(network.id)) throw Error('链 ID 不匹配');
      if (!read) return {url, block: quantity(await rpc('eth_blockNumber')), value: null};
      const header = await rpc('eth_getBlockByNumber', ['latest', false]);
      const block = quantity(header?.number);
      if (!/^0x[0-9a-f]{64}$/i.test(header.hash)) throw Error('RPC 区块哈希格式不正确');
      // A height can point to a different block between two reads after a reorg.
      const value = await read(rpc, {blockHash: header.hash, requireCanonical: true});
      return {url, block, blockHash: header.hash, value};
    } catch (error) {
      signal?.throwIfAborted();
      errors.push(new URL(url).host + ' · ' + error.message);
    }
  }
  throw Error(errors.join(' / '));
}

export async function confirmWalletContext(wallet, network, account) {
  if (!network.writable) throw Error('当前网络只读');
  const chain = await wallet.request({method: 'eth_chainId'});
  if (quantity(chain) !== BigInt(network.id)) throw Error('钱包网络已改变，请重新连接');
  const accounts = await wallet.request({method: 'eth_accounts'});
  if (!accounts[0] || accounts[0].toLowerCase() !== account.toLowerCase()) throw Error('钱包账户已改变，请重新连接');
}

export async function switchWalletNetwork(wallet, network) {
  if (!network.writable) throw Error('当前网络只读');
  if (quantity(await wallet.request({method: 'eth_chainId'})) === BigInt(network.id)) return;
  const chainId = '0x' + network.id.toString(16);
  const switchChain = () => wallet.request({method: 'wallet_switchEthereumChain', params: [{chainId}]});
  try {
    await switchChain();
  } catch (error) {
    if (error.code !== 4902) throw error;
    if (network.id === 31337) throw Error('请在钱包添加本机网络：127.0.0.1:8545，链 ID 31337，币种 ETH，再连接。');
    await wallet.request({method: 'wallet_addEthereumChain', params: [{
      chainId, chainName: network.name, rpcUrls: [network.urls[0]],
      nativeCurrency: {name: network.symbol, symbol: network.symbol, decimals: 18},
      blockExplorerUrls: [network.explorer],
    }]});
    await switchChain();
  }
  if (quantity(await wallet.request({method: 'eth_chainId'})) !== BigInt(network.id)) throw Error('钱包尚未切换至 ' + network.name);
}
