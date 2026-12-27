import { build } from 'esbuild';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const out = 'standalone';
await mkdir(out,{ recursive:true });
await build({
  entryPoints: ['runtime/server.mjs'], outfile: out + '/wasd.mjs', bundle:true,
  format:'esm', platform:'node', target:'node22', external:['@electric-sql/pglite'],
  banner: { js: "const Deno = {env:{get:()=>undefined}};" },
  plugins:[{
    name:'wasd-node',
    setup(plugin) {
      plugin.onResolve({filter:/^(jsr:@supabase\/supabase-js@.*|\.\/kv_store\.tsx)$/},
        () => ({path:resolve('runtime/bridge.mjs')}));
      plugin.onResolve({filter:/^npm:hono@/}, args => plugin.resolve(
        args.path.replace(/^npm:hono@[0-9.]+/,'hono'), { resolveDir:process.cwd(), kind:'import-statement' }));
    },
  }],
});
await Promise.all([
  cp('build', out + '/site', {recursive:true}),
  cp('src/supabase/migrations', out + '/migrations', {recursive:true}),
  cp('node_modules/@electric-sql/pglite', out + '/node_modules/@electric-sql/pglite', {
    recursive:true, filter:name => !name.endsWith('.map'),
  }),
  cp('node_modules/hono/LICENSE', out + '/HONO-LICENSE.txt'),
]);
for (const [file,args] of [['start',''],['sample',' --sample']]) {
  const cmd = [
    '@echo off', 'setlocal', 'cd /d "%~dp0"', 'chcp 65001 >nul',
    'set "WASD_NODE=node"', 'if exist "runtime\\node.exe" set "WASD_NODE=%~dp0runtime\\node.exe"',
    '"%WASD_NODE%" wasd.mjs --open' + args, 'if errorlevel 1 pause', '',
  ];
  const mac = [
    '#!/bin/sh', 'cd "$(dirname "$0")" || exit 1', 'NODE=node',
    'if [ -x ./runtime/node ]; then NODE=./runtime/node; fi', 'exec "$NODE" wasd.mjs --open' + args, '',
  ];
  await writeFile(out + '/' + file + '.cmd',cmd.join('\r\n'));
  await writeFile(out + '/' + file + '.command',mac.join('\n'),{mode:0o755});
}
await cp('runtime/使用说明.md',out + '/使用说明.md');
console.log('WASD · ' + resolve(out));
