import {testnetProvider, actors} from './network.mjs';
import {formatEther} from 'ethers';
const provider = await testnetProvider();
try {
  console.log(JSON.stringify({checkedAt:new Date().toISOString(),chainId:10143,blockNumber:await provider.getBlockNumber()},null,2));
  if (process.env.DESIGNER_ADDRESS) {
    for (const address of actors()) console.log(`${address}: ${formatEther(await provider.getBalance(address))} test MON`);
  }
} finally { provider.destroy(); }
