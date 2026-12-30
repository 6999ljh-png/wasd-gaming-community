import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { deploy } from '../worker/releases.mjs';
import { currentPublication, activate } from '../worker/publication.mjs';
import { bindings } from './site-db.mjs';
import { vaultFixture } from './vault-fixture.mjs';
import { migrate } from '../worker/managed-db.mjs';
import { migrations, planOf, validate } from '../deploy/migrations.mjs';
import { audience, endpoint, repository, site, storage, checkFiles } from '../worker/release-format.mjs';

const {privateKey, publicKey}=await generateKeyPair('RS256');
const files=await migrations(),plan=planOf(files);
const a={commit:'a'.repeat(40),slot:'a',storage,digest:'1'.repeat(64),schema:validate(files)};
const b={...a,commit:'b'.repeat(40),slot:'b',digest:'2'.repeat(64)};
async function services(env={}) {
  Object.assign(env,bindings({empty:true}));
  await migrate(env.DB,plan.slice(0,3));
  env.ASSETS={fetch:async()=>new Response('name="wasd-revision" content="'+env.built+'"')};
  env.built=a.commit;
  return env;
}
async function publish(env,release,changes={},sql=plan) {
  const {commit}=release, now=Math.floor(Date.now()/1000);
  const token=await new SignJWT({
    repository,repository_id:'1096243462',repository_owner_id:'243164141',
    sha:commit,workflow_sha:commit,run_number:release.slot==='a'?'10':'11',environment:'production',
    ref:'refs/heads/main',runner_environment:'github-hosted',event_name:'push',
    workflow_ref:repository+'/.github/workflows/deploy.yml@refs/heads/main',
    iss:'https://token.actions.githubusercontent.com',aud:audience(release),
    iat:now,nbf:now-1,exp:now+180,...changes,
  }).setProtectedHeader({alg:'RS256'}).sign(privateKey);
  const request=new Request(site+endpoint,{method:'POST',headers:{'Authorization':'Bearer '+token}});
  return deploy(request,env,release,sql,publicKey);
}

test('only the designated main workflow may approve that exact artifact and slot',async()=>{
  const env=await services();
  for (const change of [
    {repository:'other/repo'},{repository_id:'0'},{repository_owner_id:'1'},
    {ref:'refs/heads/feature'},{event_name:'pull_request'},{workflow_sha:b.commit},
    {sha:b.commit,workflow_sha:b.commit},{environment:'test'},{workflow_ref:'wrong'},
    {aud:audience({...a,slot:'b'})},{aud:audience({...a,digest:b.digest})},
    {exp:1},{runner_environment:'self-hosted'},
  ]) assert.equal((await publish(env,a,change)).status,403);
  assert.equal(await currentPublication(env.DB),null);
  assert.equal((await env.DB.prepare('SELECT count(*) n FROM d1_migrations').first()).n,3);
  assert.equal((await publish(env,a)).status,200);
  assert.equal((await publish(env,a)).status,409);
  assert.equal((await publish(env,a,{run_number:'12'})).status,409);
});

test('wrong files, unavailable KV, mismatched storage and a broken migration preserve the active release',async()=>{
  const env=await services();
  assert.equal((await publish(env,a)).status,200);
  assert.equal((await publish(env,b)).status,409);
  env.built=b.commit;
  assert.equal((await publish(env,{...b,storage:'9'.repeat(64)})).status,409);
  assert.equal((await publish({...env,IMAGES:{get:async()=>{throw Error('unavailable')}}},b)).status,503);
  const extra=[...plan,{name:'extra.sql',statements:['CREATE TABLE pending_changes(x TEXT)','not SQL']}];
  assert.equal((await publish(env,{...b,schema:{...b.schema,count:extra.length}},{},extra)).status,503);
  assert.equal(await env.DB.prepare("SELECT name FROM sqlite_master WHERE name='pending_changes'").first(),null);
  assert.equal((await currentPublication(env.DB)).commit,a.commit);
  assert.equal((await publish(env,b)).status,200);
  assert.equal((await currentPublication(env.DB)).commit,b.commit);
  assert.equal((await publish(env,a)).status,409);
});

test('first publication blocks an unmigrated external identity or image',async()=>{
  for (const external of [true,false]) {
    const env=await services();
    if (external) env.DB.db.exec("INSERT INTO players(id,name,avatar,created,seen,site_identity) VALUES('u','u','a',0,0,'legacy')");
    else env.DB.db.exec("INSERT INTO players(id,name,avatar,created,seen,login_key,password_hash) VALUES('u','u','a',0,0,'x','x'); INSERT INTO uploads VALUES('/media/old','u',0)");
    assert.equal((await publish(env,a)).status,409);
    assert.equal(await currentPublication(env.DB),null);
    assert.equal((await env.DB.prepare('SELECT count(*) n FROM players').first()).n,1);
  }
});

test('signed deployment archives the last pre-number schema, numbers an inactive player before cutover and preserves the number on the next release',async()=>{
  const {env,store}=await vaultFixture();
  await services(env);
  const old=plan.slice(0,35);
  await migrate(env.DB,old);
  const owner=crypto.randomUUID();
  await env.DB.prepare("INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES (?,'inactive','hash','旧玩家','wasd:0',1,1)").bind(owner).run();
  const live={...b,run:9,schema:validate(files.slice(0,old.length))};
  await env.DB.prepare('INSERT INTO wasd_publication(id,run,origin,manifest) VALUES(1,9,?,?)')
    .bind(site,JSON.stringify(live)).run();
  const lookup=()=>env.DB.prepare('SELECT number FROM wasd_numbers WHERE player=?').bind(owner).first();
  assert.equal((await publish(env,a)).status,200);
  assert.equal(store.size,1);
  const {number}=await lookup();
  assert.match(number,/^[1-9]\d{7}$/);
  assert.equal((await currentPublication(env.DB)).commit,a.commit);
  env.built=b.commit;
  assert.equal((await publish(env,b)).status,200);
  assert.equal(store.size,2);
  assert.equal((await lookup()).number,number);
  assert.equal((await currentPublication(env.DB)).commit,b.commit);
});

test('a competing approval loses the atomic release switch',async()=>{
  const {DB}=await services();
  await migrate(DB,plan);
  assert.equal(await activate(DB,null,{...a,run:10},site),true);
  assert.equal(await activate(DB,null,{...b,run:11},site),false);
  assert.equal((await currentPublication(DB)).slot,'a');
});

test('static assets cannot claim API, image or release paths',()=>{
  const good={'/index.html':btoa('<script src="/assets/app.js"></script>'),'/offline.html':btoa('offline'),'/assets/app.js':btoa('app')};
  checkFiles(good);
  for(const path of ['/api/1/p.js','/media/file.png','/_wasd/candidate.json','/version.json','/../key.txt','/.env']) {
    assert.throws(()=>checkFiles({...good,[path]:''}),undefined,path);
  }
});

test('a failed backup or restore check keeps the release and original schema in place',async()=>{
  const env=await services();
  await publish(env,a);
  env.built=b.commit;
  Object.assign(env,{WASD_TURNSTILE:'1',TURNSTILE_SECRET:'local'});
  assert.equal((await (await publish(env,b)).json()).error,'guard_configuration');
  Object.assign(env,{WASD_TOTP_KEY:'01'.repeat(32),WASD_ARCHIVE_KEY:'02'.repeat(32),VAULT:{},
    RECOVERY:{getByName:()=>({verify:async()=>({ok:false})})}});
  assert.equal((await (await publish(env,b)).json()).error,'archive_check');
  assert.equal((await currentPublication(env.DB)).commit,a.commit);
  assert.equal((await env.DB.prepare('SELECT count(*) n FROM d1_migrations').first()).n,plan.length);
});

test('an otherwise ready candidate with a changed authentication key cannot replace the active app',async()=>{
  const env=await services();
  Object.assign(env,{WASD_TURNSTILE:'1',TURNSTILE_SECRET:'local',WASD_TOTP_KEY:'03'.repeat(32),
    WASD_ARCHIVE_KEY:'04'.repeat(32),VAULT:{},RECOVERY:{}});
  assert.equal((await publish(env,a)).status,200);
  env.built=b.commit;
  env.WASD_TOTP_KEY='05'.repeat(32);
  assert.equal((await (await publish(env,b)).json()).error,'guard_binding');
  assert.equal((await currentPublication(env.DB)).commit,a.commit);
});
