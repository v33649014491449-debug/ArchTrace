import fs from 'node:fs/promises';
import {network} from 'hardhat';
import {BrowserProvider, ContractFactory, sha256, toUtf8Bytes, ZeroHash} from 'ethers';
export const hash = value => sha256(toUtf8Bytes(typeof value === 'string' ? value : JSON.stringify(value)));
export const scopeKey = name => hash(`ArchTrace/DEMO-PARK-001/${name}`);
export async function createEVM() {
  const artifact = JSON.parse(await fs.readFile(new URL('../artifacts/contracts/ArchTrace.sol/ArchTrace.json',import.meta.url)));
  const connection = await network.connect('hardhat');
  const provider = new BrowserProvider(connection.provider); provider.pollingInterval = 30;
  const signers = await Promise.all([0,1,2,3,4].map(i=>provider.getSigner(i)));
  const addresses = await Promise.all(signers.slice(0,4).map(s=>s.getAddress()));
  const contract = await new ContractFactory(artifact.abi,artifact.bytecode,signers[0]).deploy(...addresses);
  await contract.waitForDeployment();
  return {chain:{disconnect:async()=>{provider.destroy();await connection.close();}},provider,signers,contract,artifact,compiler:'0.8.31 / optimizer 200 / Osaka',addresses,zero:ZeroHash};
}
