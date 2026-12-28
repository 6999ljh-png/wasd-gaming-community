import { build } from 'esbuild';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { checkFiles, storage } from '../worker/release-format.mjs';
import { migrations, planOf, validate } from '../deploy/migrations.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const commit=process.env.GITHUB_SHA || '0'.repeat(40);
if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('Invalid revision');
const sql=await migrations();
const schema=validate(sql);
const worker=(await build({
  entryPoints:['worker/entry.mjs'],bundle:true,write:false,format:'esm',external:['cloudflare:workers'],
  define:{__WASD_PLAN:JSON.stringify(planOf(sql))},
  target:'es2022',platform:'browser',minify:true,legalComments:'inline',
})).outputFiles[0].contents;

const files={};
for (const name of (await readdir('build',{recursive:true})).sort()) {
  const path=join('build',name);
  if (!(await stat(path)).isFile()) continue;
  const url='/'+relative('build',path).replaceAll('\\','/');
  files[url]=(await readFile(path)).toString('base64');
}
checkFiles(files);
if (!files['/art/duo.webp']) throw Error('Missing artwork');
if (process.env.GITHUB_SHA && !Buffer.from(files['/index.html'],'base64').includes('name="wasd-revision" content="'+commit+'"')) {
  throw Error('Revision mismatch');
}
// Assets are uploaded from build/ by Wrangler. The CI artifact is used only
// for independent, byte-for-byte verification. No scripts are fetched at runtime.
const release={commit,backend:hash(worker),assets:hash(JSON.stringify(files)),storage,schema};
release.digest=hash(JSON.stringify(release));
await mkdir('dist',{recursive:true});
await writeFile('dist/api.mjs',worker);
await writeFile('dist/frontend.json',JSON.stringify({release,files}));
console.log('WASD',commit,Object.keys(files).length,'static files. Release digest:',release.digest);
