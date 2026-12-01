import fs from 'node:fs/promises';
import {Contract, ContractFactory, Wallet, keccak256} from 'ethers';
import {testnetProvider, actors} from './network.mjs';
const resume=process.argv.includes('--resume');
if (!resume&&!process.argv.includes('--broadcast')) throw Error('Read the checklist; append -- --broadcast to send, or -- --resume to recover an existing transaction.');
const provider = await testnetProvider();
try {
  const artifact = JSON.parse(await fs.readFile(new URL('../artifacts/contracts/ArchTrace.sol/ArchTrace.json',import.meta.url)));
  const manifestPath=new URL('../deployments/10143.json',import.meta.url),pendingPath=new URL('../deployments/10143-pending.json',import.meta.url);
  try { await fs.access(manifestPath); throw Error('Manifest exists; preserve this deployment. Explicitly archive it before a fresh deployment.'); }
  catch(e) { if (e.code !== 'ENOENT') throw e; }
  let pending;
  if(resume){pending=JSON.parse(await fs.readFile(pendingPath));if(pending.chainId!==10143)throw Error('Pending record chain mismatch');}
  else {
    try{await fs.access(pendingPath);throw Error('Pending record exists. Use -- --resume; do not broadcast another deployment blindly.');}catch(e){if(e.code!=='ENOENT')throw e;}
    const addresses=actors();
    if(!process.env.PRIVATE_KEY)throw Error('Missing dedicated testnet deployer PRIVATE_KEY');
    const wallet=new Wallet(process.env.PRIVATE_KEY,provider);
    const contract=await new ContractFactory(artifact.abi,artifact.bytecode,wallet).deploy(...addresses);
    const tx=contract.deploymentTransaction();
    console.log(`Broadcast deployment: ${tx.hash}\nhttps://testnet.monadscan.com/tx/${tx.hash}`);
    pending={chainId:10143,transactionHash:tx.hash,deployer:wallet.address,constructorArguments:addresses,createdAt:new Date().toISOString(),expectedRuntimeCodeHash:keccak256(artifact.deployedBytecode)};
    await fs.writeFile(pendingPath,JSON.stringify(pending,null,2),{flag:'wx'});
  }
  const receipt=await provider.waitForTransaction(pending.transactionHash,2,60000);
  if(!receipt)throw Error('Receipt still pending. Recheck explorer and use -- --resume.');
  if(receipt.status!==1||!receipt.contractAddress)throw Error('Deployment failed; preserve the pending record for investigation.');
  const address=receipt.contractAddress,code=await provider.getCode(address);
  if(code==='0x'||keccak256(code)!==pending.expectedRuntimeCodeHash)throw Error('Runtime bytecode does not match the compiled deployment');
  const deployed=new Contract(address,artifact.abi,provider);
  for(const [i,actor] of pending.constructorArguments.entries())if(await deployed.role(actor)!==BigInt(1<<i))throw Error('Deployed role mismatch');
  const manifest={...pending,address,blockNumber:receipt.blockNumber,blockHash:receipt.blockHash,compiler:'0.8.31',evmVersion:'osaka',optimizerRuns:200,runtimeCodeHash:keccak256(code),confirmedAt:new Date().toISOString(),explorer:`https://testnet.monadscan.com/address/${address}`,sourceVerified:false};
  await fs.writeFile(manifestPath,JSON.stringify(manifest,null,2),{flag:'wx'});
  console.log(JSON.stringify(manifest,null,2));
} finally { provider.destroy(); }
