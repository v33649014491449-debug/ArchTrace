import fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {testnetProvider} from './network.mjs';
const manifest = JSON.parse(await fs.readFile(new URL('../deployments/10143.json',import.meta.url)));
const provider = await testnetProvider();
try { if (await provider.getCode(manifest.address) === '0x') throw Error('No contract at manifest address'); }
finally { provider.destroy(); }
// Pass argv without constructing a shell command containing credentials.
const cli = new URL('../node_modules/hardhat/dist/src/cli.js',import.meta.url);
const {fileURLToPath} = await import('node:url');
const result = spawnSync(process.execPath,[fileURLToPath(cli),'verify','--network','monadTestnet',manifest.address,...manifest.constructorArguments],{stdio:'inherit',env:process.env});
process.exitCode = result.status ?? 1;
