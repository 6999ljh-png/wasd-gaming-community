import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { site, audience, repository, endpoint } from '../worker/release-format.mjs';
import { migrate } from '../worker/managed-db.mjs';
import { migrations, planOf, validate } from './migrations.mjs';
import { localSafety } from './check-safety.mjs';
import { localAuth } from './check-auth.mjs';
import { buildsConfig, storageFor } from './builds.mjs';

const {release,files}=JSON.parse(await readFile('dist/frontend.json','utf8'));
const sql=await migrations();
const plan=planOf(sql);
assert.deepEqual(validate(sql),release.schema);
const dbId='00000000-0000-4000-8000-000000000001',kvId='f'.repeat(32),vaultId='1'.repeat(32);
const local=storageFor(dbId,kvId);
const config=buildsConfig({slot:'a',db:dbId,kv:kvId,vault:vaultId,release:{...release,storage:local}},local);

// Use dummy resource IDs for a local Wrangler dry run. No API token or
// production database is required in GitHub Actions.
if (!process.argv.includes('--test-only')) {
  await mkdir('dist/bundle',{recursive:true});
  await copyFile('dist/api.mjs','dist/bundle/api.mjs');
  await writeFile('dist/wrangler.json',JSON.stringify(config));
  const {PATH,HOME,TMPDIR}=process.env;
  const result=spawnSync(process.execPath,['deploy/node_modules/wrangler/bin/wrangler.js','deploy',
    '--no-bundle','--config','dist/wrangler.json','--dry-run'],{stdio:'inherit',env:{
      PATH,HOME,TMPDIR,CI:'true',WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_PATH:resolve('.wrangler/logs')+'/',
    }});
  assert.equal(result.status,0);
}

// Run the real bundle with isolated GitHub keys, login providers, D1 and KV.
const auth=await localAuth();
const safety=localSafety();
const {publicKey,privateKey}=await generateKeyPair('RS256');
const kid='isolated-key';
const jwk={...await exportJWK(publicKey),kid,alg:'RS256',use:'sig'};
const common={modules:true,compatibilityDate:config.compatibility_date,d1Databases:{DB:dbId}};
const instance=slot=>({
  ...common,name:slot,scriptPath:'dist/api.mjs',kvNamespaces:{IMAGES:kvId,VAULT:vaultId},
  durableObjects:{SIGNALS:{className:'PlayerSignals',useSQLite:true},RECOVERY:{className:'RecoveryCheck',useSQLite:true}},
  bindings:{...safety.bindings,WASD_TOTP_KEY:'11'.repeat(32),WASD_ARCHIVE_KEY:'22'.repeat(32),WASD_SLOT:slot,WASD_RELEASE:JSON.stringify(release)},
  assets:{directory:resolve('build'),binding:'ASSETS',run_worker_first:true,
    routerConfig:{has_user_worker:true},assetConfig:{html_handling:'none',not_found_handling:'none'}},
  outboundService:async request=>{
    if(request.url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')return safety.provider(request);
    if(request.url!=='https://token.actions.githubusercontent.com/.well-known/jwks') return auth.provider(request);
    return Response.json({keys:[jwk]});
  },
});
const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[
  {...common,name:'router',scriptPath:'worker/router.mjs',bindings:{WASD_ORIGIN:site},
    serviceBindings:{A:'a',B:'b'}},instance('a'),instance('b'),
]}));
const ask=(path,options)=>mf.dispatchFetch(site+path,options);
const {commit}=release;
try {
  const db=await mf.getD1Database('DB','router');
  const images=await mf.getKVNamespace('IMAGES','a');
  await migrate(db,plan.slice(0,3));
  const initial=await ask('/version.json');
  assert.equal(initial.status,200);
  assert.equal((await initial.json()).slot,null);
  assert.equal((await ask('/')).status,503);
  const candidate=await (await ask('/_wasd/candidate')).json();
  assert.deepEqual(candidate,{...release,slot:'a'});
  assert.equal((await ask(endpoint,{method:'POST'})).status,401);
  const sign=async(slot,run)=>new SignJWT({
    repository,repository_id:'1096243462',repository_owner_id:'243164141',ref:'refs/heads/main',
    workflow_ref:repository+'/.github/workflows/deploy.yml@refs/heads/main',workflow_sha:commit,
    runner_environment:'github-hosted',environment:'production',event_name:'push',sha:commit,run_number:String(run),
  }).setProtectedHeader({alg:'RS256',kid}).setAudience(audience({...candidate,slot}))
    .setIssuer('https://token.actions.githubusercontent.com').setIssuedAt().setNotBefore('0s').setExpirationTime('120s').sign(privateKey);
  const token=await sign('a',1);
  const publish=(approval=token)=>ask(endpoint,{method:'POST',headers:{Authorization:'Bearer '+approval}});
  const launched=await publish();
  assert.equal(launched.status,200,'Activation HTTP '+launched.status+' '+(await launched.text()).slice(0,110));
  assert.equal((await publish()).status,403);
  assert.equal((await (await ask('/version.json')).json()).slot,'a');
  assert.equal(await migrate(db,plan),0);
  const ledger=await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all();
  assert.deepEqual(ledger.results.map(r=>r.name),plan.map(p=>p.name));
  for (const [path,data] of Object.entries(files)) {
    const r=await ask(path==='/index.html'?'/':path);
    assert.equal(r.status,200,path);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(data,'base64')),path+' changed');
  }
  const health=await ask('/api/1/health');
  assert.equal(health.headers.get('x-wasd-api-commit'),commit);
  assert.deepEqual(await health.json(),{status:'ok',database:true,images:true});
  const password=crypto.randomUUID();
  const headers={Origin:site,'Content-Type':'application/json'};
  const user={email:'local_profile',password,name:'本地测试'};
  const register=data=>ask('/api/1/session/signup',{method:'POST',headers,body:JSON.stringify(data)});
  assert.equal((await register(user)).status,428);
  const signup=await register({...user,turnstile:safety.proof()});
  assert.equal(signup.status,200,'Signup failed');
  const {id}=await signup.json();
  const number=await db.prepare('SELECT number FROM wasd_numbers WHERE player=?').bind(id).first('number');
  assert.match(number,/^[1-9]\d{7}$/);
  headers.cookie=signup.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await ask('/api/1/session',{headers})).json()).id,id);
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const upload=await ask('/api/1/upload/avatar',{method:'POST',headers,body:JSON.stringify({image})});
  assert.equal(upload.status,200);
  const {url}=await upload.json();
  assert.equal(Buffer.from(await images.get(url,'arrayBuffer')).toString('base64'),image.split(',')[1]);
  assert.equal((await ask(url)).status,404);
  assert.equal((await ask(url,{headers})).status,200);
  const profile=await ask('/api/1/users/'+id+'/profile',{method:'PUT',headers,
    body:JSON.stringify({name:'本地测试',avatar:url,bio:'',gamePreferences:[]})});
  assert.equal(profile.status,200);
  const bytes=await ask(url);
  assert.equal(bytes.status,200);
  assert.equal(Buffer.from(await bytes.arrayBuffer()).toString('base64'),image.split(',')[1]);
  // Simulate the next promotion with the second service and the same test
  // fixture. D1 and KV must still serve the existing session and avatar.
  assert.equal((await publish(await sign('b',2))).status,200);
  assert.equal((await (await ask('/version.json')).json()).slot,'b');
  assert.equal((await (await ask('/api/1/session',{headers})).json()).id,id);
  assert.equal(Buffer.from(await (await ask(url)).arrayBuffer()).toString('base64'),image.split(',')[1]);
  assert.equal(await migrate(db,plan),0);
  const updated=await auth.verify(ask,headers,id,password,db);
  headers.cookie=updated.cookie;
  assert.equal((await (await ask('/api/1/auth/user',{headers})).json()).user.wasdNumber,number);
  assert.equal((await (await ask('/api/1/players/'+number)).json()).player.id,id);
  await safety.verify(ask,headers,id,updated.password,db);
  const close=await ask('/api/1/account',{method:'DELETE',headers,body:JSON.stringify({confirm:id,password:updated.password})});
  assert.equal(close.status,200);
  assert.equal((await ask('/api/1/players/'+number)).status,404);
  assert.deepEqual(await db.prepare('SELECT player FROM wasd_numbers WHERE number=?').bind(number).first(),{player:null});
  assert.equal((await ask(url)).status,404);
  assert.equal(await images.get(url),null);
  console.log('Verified signed cutovers, private Workers, Static Assets, D1 migration, WASD number lifecycle, sessions, Gmail, Google, Steam, recovery, KV, challenges, real-time friend requests, messaging, matching, session revocation, reports and moderation.');
} finally {await mf.dispose()}
