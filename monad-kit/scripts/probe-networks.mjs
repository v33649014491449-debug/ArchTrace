import {networks, readNetwork} from '../web/networks.js';

const targets = process.argv.includes('--local') ? networks : networks.filter(network => network.id !== 31337);
const results = await Promise.all(targets.map(async network => {
  try {
    const {block, url} = await readNetwork(network);
    return {network: network.name, chainId: network.id, block: String(block), endpoint: url};
  } catch (error) {
    process.exitCode = 1;
    return {network: network.name, chainId: network.id, error: error.message};
  }
}));
console.log(JSON.stringify({observedAt: new Date().toISOString(), results}, null, 2));
