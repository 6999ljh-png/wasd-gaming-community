import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, exportJWK } from 'jose';
import { buildsConfig,canStage,storageFor,waitForBuild,publishPrepared } from '../deploy/builds.mjs';
import { migrationName } from '../deploy/cloudflare.mjs';
import { migrations } from '../deploy/migrations.mjs';
import { managed,nextTarget } from '../worker/production.mjs';
import { migrate } from '../worker/managed-db.mjs';
import { mediaGrant,objectEndpoint,storeMedia } from '../worker/site-media.mjs';
import { site } from '../worker/release-format.mjs';
import { bindings } from './site-db.mjs';

const commit='c'.repeat(40);
const contract={backend:'d'.repeat(64),api:'e'.repeat(64),schema:{count:2,hash:'a'.repeat(64)}};
const first=nextTarget(null), second=nextTarget(first);
const active={source:'github-actions',commit:'a'.repeat(40),target:first};
const plan=(await migrations()).map(f=>({name:migrationName(f),statements:f.sql.split('--> statement-breakpoint')}));

test('Workers Builds only stages the opposite slot on the pinned storage',async()=>{
  assert.equal(canStage(first.origin,{source:'sites'},commit),true);
  assert.equal(canStage(first.origin,active,commit),false);
  assert.equal(canStage(second.origin,active,commit),true);
  assert.equal(canStage(second.origin,active,active.commit),false);
  assert.deepEqual(nextTarget(second),first);
  for(const target of [{...first,storage:'0'.repeat(64)},{...first,origin:first.origin+'.example'}]){
    assert.ok(!managed(target));
    assert.throws(()=>canStage(second.origin,{...active,target},commit));
  }
  const uuid='12345678-1234-4444-8888-123456789012';
  assert.throws(()=>buildsConfig({slot:'a',commit,contract,uuid}));
  const config=buildsConfig({slot:'b',commit,contract,uuid},
    {origins:[first.origin,second.origin],storage:storageFor(uuid)});
  assert.equal(config.vars.WASD_ORIGIN,second.origin);
  assert.equal(config.d1_databases[0].database_id,uuid);
  assert.equal(config.vars.WASD_API,contract.api);
  assert.equal(config.r2_buckets,undefined);
});

test('stale, mismatched and incomplete candidates never pass GitHub validation',async()=>{
  const correct={commit,api:contract.api,backend:contract.backend,storage:second.storage};
  const read=changes=>async url=>{
    assert.equal(new URL(url).origin,second.origin);
    return Response.json({...correct,...changes});
  };
  assert.deepEqual(await waitForBuild(active,commit,contract,{read:read({}),timeout:0}),second);
  for(const diff of [{commit:active.commit},{api:''},{backend:''},{storage:'0'.repeat(64)}]){
    await assert.rejects(waitForBuild(active,commit,contract,{read:read(diff),timeout:0}),/unchanged/);
  }
});

test('bundled migrations are atomic, immutable and safe to replay',async()=>{
  const {DB}=bindings({empty:true});
  assert.equal(await migrate(DB,plan),plan.length);
  assert.equal(await migrate(DB,plan),0);
  const extra={name:'extra',statements:['CREATE TABLE test_migrate(id TEXT)','no such SQL']};
  await assert.rejects(migrate(DB,[...plan,extra]));
  assert.equal((await DB.prepare("SELECT name FROM sqlite_master WHERE name='test_migrate'").first()),null);
  assert.equal(await migrate(DB,plan),0);
  await assert.rejects(migrate(DB,plan.slice(0,1)),/history/);
  await assert.rejects(migrate(DB,[{...plan[0],name:'wrong'},plan[1]]),/history/);
  await assert.rejects(migrate(bindings().DB,plan),/unrelated/);
  assert.equal(await migrate(DB,[...plan,{...extra,statements:extra.statements.slice(0,1)}]),1);
});

test('a database upgrade keeps existing accounts and indexes match cleanup',async()=>{
  const {DB}=bindings({empty:true});
  const prefix=plan.slice(0,2);
  await migrate(DB,prefix);
  await DB.prepare("INSERT INTO players(id,site_identity,name,avatar,created,seen) VALUES ('x','test','X','a',1,1)").run();
  assert.equal(await migrate(DB,plan),plan.length-prefix.length);
  assert.equal(await migrate(DB,plan),0);
  assert.equal((await DB.prepare("SELECT name FROM players WHERE id='x'").first()).name,'X');
  const query=await DB.prepare("EXPLAIN QUERY PLAN DELETE FROM seats WHERE player='x'").all();
  assert.ok(query.results.some(r=>r.detail.includes('room_messages_ticket')));
});

test('retry temporary readiness failures only after rechecking main',async()=>{
  const calls=[];
  const answers=[Response.json({error:'database_prepare_failed'},{status:503}),
    Response.json({error:'backend_unavailable'},{status:503}),Response.json({ok:true})];
  const ops={
    checkMain:async()=>calls.push('head'),
    deliver:async()=>{calls.push('publish');return answers.shift()},
    wait:async delay=>calls.push(delay),
  };
  await publishPrepared(ops);
  assert.deepEqual(calls,['head','publish',5000,'head','publish',15000,'head','publish']);
  let sent=0;
  const fail=async()=>{sent++;return Response.json({error:'database_prepare_failed'},{status:503})};
  await assert.rejects(publishPrepared({...ops,deliver:fail,checkMain:async()=>{if(sent)throw Error('moved')}}),/moved/);
  assert.equal(sent,1);
  sent=0;
  await assert.rejects(publishPrepared({...ops,deliver:fail}),/database_prepare_failed/);
  assert.equal(sent,4);
  for(const [status,error] of [[403,'identity'],[409,'stale_run'],[409,'existing_data_or_concurrent_publish'],
      [503,'candidate_mismatch'],[503,'publication_unavailable']]){
    sent=0;
    await assert.rejects(publishPrepared({...ops,deliver:async()=>{sent++;return Response.json({error},{status})}}));
    assert.equal(sent,1);
  }
});

test('the media ticket cannot touch a different upload or published assets',async()=>{
  const {privateKey}=await generateKeyPair('ES256',{extractable:true});
  const env={WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(privateKey)),BUCKET:{
    delete:()=>assert.fail('unauthorized delete'),put:()=>assert.fail('unauthorized write')
  }};
  const grant=await mediaGrant('POST','/api/1/upload/avatar',privateKey);
  const send=(path,token,method='DELETE')=>{
    const body=JSON.stringify([path]);
    return storeMedia(new Request(site+objectEndpoint,{method,body,
      headers:{authorization:'Bearer '+token,'X-WASD-Object':path,'Content-Length':String(body.length)}}),env);
  };
  const unrelated='/media/'+crypto.randomUUID()+'.png';
  assert.equal((await send(unrelated,grant.token,'PUT')).status,403);
  assert.equal((await send(unrelated,grant.token)).status,403);
  assert.equal((await send(unrelated,'invalid')).status,403);
  const remove=await mediaGrant('DELETE','/api/1/account',privateKey);
  assert.equal((await send('wasd-web/v1/files/hidden',remove.token)).status,403);
  assert.equal((await send(unrelated,remove.token,'PUT')).status,403);
  assert.equal(await mediaGrant('GET','/api/1/health',privateKey),undefined);
});
