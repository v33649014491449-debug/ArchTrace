import fs from 'node:fs/promises';
import {keccak256} from 'ethers';
const artifact = JSON.parse(await fs.readFile(new URL('../artifacts/contracts/ArchTrace.sol/ArchTrace.json', import.meta.url)));
await fs.writeFile(new URL('../web/abi.json',import.meta.url), JSON.stringify(artifact.abi,null,2));
await fs.writeFile(new URL('../web/runtime.json', import.meta.url), JSON.stringify({keccak256: keccak256(artifact.deployedBytecode)}, null, 2) + '\n');
console.log('Exported the ABI and deployed runtime fingerprint.');
