import {build} from 'esbuild';
import {mkdir, readFile, writeFile, cp} from 'node:fs/promises';

await cp('client', 'dist/client', {recursive:true});
await mkdir('drizzle/meta', {recursive:true});
const sections = await Promise.all(['identity','workgroup'].map(name => readFile('src/' + name + '.sql','utf8')));
await writeFile('drizzle/0000_journal.sql', sections.map(s => s.trim()).join('\n--> statement-breakpoint\n') + '\n');
const entry = {idx:0,version:'6',when:1796083200000,tag:'0000_journal',breakpoints:true};
await writeFile('drizzle/meta/_journal.json', JSON.stringify({version:'7',dialect:'sqlite',entries:[entry]},null,2) + '\n');
if (process.env.ARCHTRACE_SITES_PROJECT_ID) {
  await mkdir('dist/.openai', {recursive:true});
  await writeFile('dist/.openai/hosting.json', JSON.stringify({
    project_id: process.env.ARCHTRACE_SITES_PROJECT_ID, d1: 'DB', r2: 'BUCKET'
  }, null, 2) + '\n');
}
await build({
  entryPoints:['src/worker.mjs'], bundle:true, minify:true, format:'esm',
  platform:'browser', target:'es2022', outfile:'dist/server/index.js', legalComments:'inline'
});
