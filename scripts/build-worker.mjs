import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { checkFiles, maxBytes } from '../worker/release-format.mjs';

async function compile(frontend) {
  const result = await build({
    entryPoints: ['worker/entry.mjs'], bundle: true, write: false,
    format: 'esm', target: 'es2022', platform: 'browser', minify: true, legalComments: 'inline',
    plugins: [{ name: 'frontend', setup(b) {
      b.onResolve({filter: /^wasd:assets$/}, () => ({namespace: 'app', path: 'assets'}));
      b.onLoad({filter: /.*/, namespace: 'app'}, () => ({loader: 'json', contents: JSON.stringify(frontend)}));
    }}],
  });
  return result.outputFiles[0].contents;
}

// Compute the server contract from the actual bundled Worker (including its
// dependencies) with an empty frontend, plus the bindings and SQL migrations.
const contract = createHash('sha256').update(await compile({backend:'', files:{}, hashes:{}}));
for (const path of ['.openai/hosting.json', ...(await readdir('drizzle')).sort().map(n => 'drizzle/' + n)]) {
  contract.update('\0' + path + '\0').update(await readFile(path));
}
const backend = contract.digest('hex');
const files = {}, hashes = {};
for (const name of (await readdir('build', {recursive:true})).sort()) {
  const path = join('build', name);
  if (!(await stat(path)).isFile()) continue;
  const url = '/' + relative('build', path).replaceAll('\\', '/');
  const bytes = await readFile(path);
  files[url] = bytes.toString('base64');
  hashes[url] = createHash('sha256').update(bytes).digest('hex');
}
checkFiles(files);
if (!files['/art/duo.webp']) throw Error('Incomplete frontend');
const payload = JSON.stringify({backend, files});
if (Buffer.byteLength(payload) > maxBytes) throw Error('Frontend exceeds the release size limit');
await mkdir('dist/server', {recursive:true});
const built = await compile({backend, files, hashes});
await writeFile('dist/server/index.js', built);
await writeFile('dist/frontend.json', payload);
await cp('.openai/hosting.json', 'dist/.openai/hosting.json');
await cp('drizzle', 'dist/drizzle', {recursive:true});
console.log('Backend contract:', backend);
console.log(Object.keys(files).length + ' public files. Worker bytes (raw, gzip)', built.length, gzipSync(built).length);
