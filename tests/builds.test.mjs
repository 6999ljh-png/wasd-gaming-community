import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildsConfig,canStage,storageFor,waitForBuild,publishPrepared } from '../deploy/builds.mjs';
import { migrations,planOf } from '../deploy/migrations.mjs';
import { migrate } from '../worker/managed-db.mjs';
import { site,storage } from '../worker/release-format.mjs';
import { bindings } from './site-db.mjs';

const commit='c'.repeat(40);
const release={commit,backend:'d'.repeat(64),assets:'e'.repeat(64),digest:'f'.repeat(64),
  storage,schema:{count:4,hash:'a'.repeat(64)}};
const active={source:'cloudflare',commit:'a'.repeat(40),storage,slot:'a',run:3};
const plan=planOf(await migrations());

test('only a private inactive service may stage with the pinned D1 and KV bindings',()=>{
  assert.equal(canStage('a',{source:'cloudflare',slot:null,run:0},commit),true);
  assert.equal(canStage('a',active,commit),false);
  assert.equal(canStage('b',active,commit),true);
  assert.equal(canStage('b',active,active.commit),false);
  assert.equal(canStage('a',{...active,slot:'b'},commit),true);
  for(const change of [{storage:'different'},{source:'unknown'},{slot:null},{slot:'other'}]){
    assert.throws(()=>canStage('b',{...active,...change},commit));
  }
  const db='12345678-1234-4444-8888-123456789012',kv='9'.repeat(32);
  const expected=storageFor(db,kv);
  const params={slot:'b',db,kv,vault:'8'.repeat(32),release:{...release,storage:expected}};
  assert.throws(()=>buildsConfig(params));
  assert.throws(()=>buildsConfig({...params,kv:'1'.repeat(32)},expected));
  const cfg=buildsConfig(params,expected);
  assert.equal(cfg.workers_dev,false);
  assert.equal(cfg.preview_urls,false);
  assert.equal(cfg.d1_databases[0].database_id,db);
  assert.equal(cfg.kv_namespaces[0].id,kv);
  assert.equal(cfg.kv_namespaces[1].binding,'VAULT');
  assert.throws(()=>buildsConfig({...params,vault:kv},expected));
  assert.deepEqual(cfg.migrations[1].new_sqlite_classes,['RecoveryCheck']);
  assert.equal(cfg.assets.run_worker_first,true);
  assert.equal(cfg.assets.binding,'ASSETS');
  assert.deepEqual(cfg.durable_objects.bindings,[{name:'SIGNALS',class_name:'PlayerSignals'},{name:'RECOVERY',class_name:'RecoveryCheck'}]);
  assert.deepEqual(cfg.migrations[0].new_sqlite_classes,['PlayerSignals']);
});

test('stale or incomplete candidates never pass GitHub validation',async()=>{
  const correct={...release,slot:'b'};
  const read=changes=>async url=>{
    assert.equal(new URL(url).origin,site);
    return Response.json({...correct,...changes});
  };
  assert.deepEqual(await waitForBuild(active,release,{read:read({}),timeout:0}),correct);
  for(const diff of [{commit:active.commit},{digest:''},{assets:''},{backend:''},{storage:'0'.repeat(64)},{slot:'a'},{schema:null}]){
    await assert.rejects(waitForBuild(active,release,{read:read(diff),timeout:0}),/unchanged/);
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

test('a failed restore rehearsal requires a fresh, successful publication with the same main',async()=>{
  const calls=[];
  const error=(reason='archive_check',status=503)=>Response.json({error:reason},{status});
  const answers=[error(),Response.json({ok:true})];
  const ops={
    checkMain:async()=>calls.push('head'),
    deliver:async()=>{calls.push('publish');return answers.shift()},
    wait:async delay=>calls.push(delay),
  };
  await publishPrepared(ops);
  assert.deepEqual(calls,['head','publish',30000,'head','publish']);
  calls.length=0;
  answers.push(error(),error());
  await assert.rejects(publishPrepared(ops),/archive_check/);
  assert.deepEqual(calls,['head','publish',30000,'head','publish']);
  calls.length=0;
  answers.push(error());
  await assert.rejects(publishPrepared({...ops,checkMain:async()=>{
    if(calls.length)throw Error('moved');
    calls.push('head');
  }}),/moved/);
  assert.deepEqual(calls,['head','publish',30000]);
  for(const response of [error('archive_scope'),error('archive_configuration'),error('archive_capacity'),
      error('archive_schema'),error('guard_binding'),error('archive_check',409),new Response(null,{status:503})]){
    calls.length=0;
    answers.push(response);
    await assert.rejects(publishPrepared(ops),/Publication refused/);
    assert.deepEqual(calls,['head','publish']);
  }
});
