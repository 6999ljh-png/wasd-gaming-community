// Only invoked by Cloudflare Workers Builds on the production branch.
// Each build is attached to its own Worker. It may update the inactive one only.
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildsConfig, canStage } from './builds.mjs';
import { site } from '../worker/release-format.mjs';

const [phase,slot] = process.argv.slice(2);
const env = process.env;
const run = (cmd,args) => {
  const child = spawnSync(cmd,args,{stdio:'inherit'});
  if (child.status!==0) throw Error(cmd + ' failed');
};
if (!['build','deploy'].includes(phase) || env.WORKERS_CI!=='1' || env.WORKERS_CI_BRANCH!=='main') {
  throw Error('Only the Cloudflare main build can stage a production Worker.');
}
const head = spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
const commit = env.WORKERS_CI_COMMIT_SHA || head;
if (!/^[a-f0-9]{40}$/.test(commit) || head!==commit) throw Error('Unexpected checkout');

if (phase==='build') {
  const opts = ['ci','--no-audit','--no-fund','--include=optional','--ignore-scripts'];
  run('npm',opts);
  run('npm',[...opts,'--prefix','deploy']);
  run(process.execPath,['scripts/build-worker.mjs','--api-only']);
} else {
  const contract=JSON.parse(await readFile('dist/contract.json','utf8'));
  const cfg=buildsConfig({slot,uuid:env.WASD_D1_ID,commit,contract});
  const actual=createHash('sha256').update(await readFile('dist/api.mjs')).digest('hex');
  if (actual!==contract.api) throw Error('API artifact changed after build');
  const version = await fetch(site+'/version.json?candidate='+commit+'-'+Date.now(),{
    redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Cache-Control':'no-cache'},
  });
  if (!version.ok) throw Error('Cannot check the live Worker');
  if (!canStage(cfg.vars.WASD_ORIGIN,await version.json(),commit)) {
    console.log('Keeping the current Worker and its data in service.');
  } else {
    await mkdir('dist/bundle',{recursive:true});
    await copyFile('dist/api.mjs','dist/bundle/api.mjs');
    await writeFile('dist/wrangler.json',JSON.stringify(cfg));
    run(process.execPath,['deploy/node_modules/wrangler/bin/wrangler.js','deploy','--no-bundle','--config','dist/wrangler.json']);
    console.log('Staged the production candidate for',commit);
  }
}
