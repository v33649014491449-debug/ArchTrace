import {copyFile,mkdir} from 'node:fs/promises';
await mkdir(new URL('./vendor/',import.meta.url),{recursive:true});
await copyFile(new URL('./node_modules/ethers/dist/ethers.min.js',import.meta.url),new URL('./vendor/ethers.js',import.meta.url));
await copyFile(new URL('./node_modules/ethers/LICENSE.md',import.meta.url),new URL('./vendor/LICENSE.ethers.md',import.meta.url));
console.log('Browser wallet library ready. Run npm start.');
