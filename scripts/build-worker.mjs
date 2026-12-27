import {build} from 'esbuild';
import {cp,mkdir,readFile,readdir,stat} from 'node:fs/promises';
import {extname,join,relative} from 'node:path';
import {gzipSync} from 'node:zlib';
const types={'.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.json':'application/json; charset=utf-8',
  '.txt':'text/plain; charset=utf-8'};
const assets={};
for(const name of await readdir('build',{recursive:true})) {
  const path=join('build',name);
  if(!(await stat(path)).isFile()) continue;
  const url='/'+relative('build',path).replaceAll('\\','/');
  const type=types[extname(url)];
  if(!type)throw Error('Unexpected file: '+url);
  assets[url]={type,data:(await readFile(path)).toString('base64')};
}
if(!assets['/index.html']||!assets['/art/duo.webp'])throw Error('Incomplete frontend');
await mkdir('dist/server',{recursive:true});
await build({
  entryPoints:['worker/entry.mjs'],outfile:'dist/server/index.js',bundle:true,
  format:'esm',target:'es2022',platform:'browser',minify:true,legalComments:'inline',
  plugins:[{name:'frontend',setup(b){
    b.onResolve({filter:/^wasd:assets$/},()=>({namespace:'app',path:'assets'}));
    b.onLoad({filter:/.*/,namespace:'app'},()=>({loader:'json',contents:JSON.stringify(assets)}));
  }}]
});
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/drizzle',{recursive:true});
const built=await readFile('dist/server/index.js');
console.log(Object.keys(assets).length+' public files. Worker bytes (raw, gzip)',built.length,gzipSync(built).length);
