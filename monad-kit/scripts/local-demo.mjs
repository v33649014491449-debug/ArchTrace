import { readFile } from 'node:fs/promises';
import { network } from 'hardhat';
import { ContractFactory, JsonRpcProvider, sha256 } from 'ethers';
import { hash, scopeKey } from './evm.mjs';

// Own the loopback listener before taking any action with its test accounts.
const server = await network.createServer('hardhat', '127.0.0.1', 8545);
await server.listen();
const provider = new JsonRpcProvider('http://127.0.0.1:8545', undefined, { cacheTimeout: -1 });
provider.pollingInterval = 100;

async function confirmed(call) {
  const receipt = await (await call).wait();
  if (receipt?.status !== 1) throw new Error('本地演练交易未成功。');
  return receipt;
}

try {
  if ((await provider.getNetwork()).chainId !== 31337n) throw new Error('演练需要本机 31337。');
  const artifact = JSON.parse(await readFile(new URL('../artifacts/contracts/ArchTrace.sol/ArchTrace.json', import.meta.url)));
  const signers = await Promise.all([0, 1, 2, 3].map(i => provider.getSigner(i)));
  const [designer, owner, supervisor, contractor] = signers;
  const addresses = await Promise.all(signers.map(s => s.getAddress()));
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode, designer).deploy(...addresses);
  await contract.waitForDeployment();
  const sample = async name => sha256(await readFile(new URL('../samples/' + name, import.meta.url)));
  const scope = scopeKey('TREE-17');
  await confirmed(contract.propose(scope, 0, await sample('TREE-17-R1.txt'), hash('苗木清单初版'), 2));
  const r1 = await contract.changeCount();
  for (const signer of signers) await confirmed(contract.connect(signer).approve(r1));
  await confirmed(contract.connect(owner).publish(r1));
  await confirmed(contract.connect(contractor).submitEvidence(scope, 1, await sample('TREE-17-evidence-R1.txt')));
  const evidence = await contract.evidenceCount();
  await confirmed(contract.connect(supervisor).inspect(evidence));
  await confirmed(contract.connect(owner).accept(evidence));
  await confirmed(contract.propose(scope, 1, await sample('TREE-17-R2.txt'), hash('苗木替换需四方重审'), 2));
  const address = await contract.getAddress();
  const query = new URLSearchParams({ network: '31337', contract: address });
  console.log([
    '本地演练已就绪 · Hardhat 31337 · http://127.0.0.1:8545',
    'TREE-17 · R1 已发布并验收 · R2 提案 ' + await contract.changeCount() + ' 待签审',
    '在已启动的建迹工作室打开 http://127.0.0.1:8877/wallet/?' + query,
    '单独运行 npm run dev 时打开 http://127.0.0.1:8788/?' + query,
    '点「读取当前构件状态」，再选 samples/TREE-17-R1.txt 核对原件。',
    ...['设计', '建设', '监理', '施工'].map((name, i) => name + '  ' + addresses[i]),
    '请保留本窗口。Ctrl+C 结束演练，重启会从 R1 重新开始。'
  ].join('\n'));
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  provider.destroy();
  await server.close();
}
