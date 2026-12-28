import { createHash } from 'node:crypto';
import { site, other, storage } from '../worker/release-format.mjs';

export const storageFor=(db,kv)=>createHash('sha256').update('wasd-1096243462/'+db+'/kv/'+kv).digest('hex');

const vaultPin='48e7a7b9cf53c3d71e80b7d95a7dc1e5715f9e19289d135975fa37875b2ee5b6';
const vaultFor=id=>createHash('sha256').update('wasd-1096243462-vault/'+id).digest('hex');

export function buildsConfig({slot,db,kv,vault,release},expected=storage) {
  if (!['a','b'].includes(slot) || !/^[a-f0-9]{40}$/.test(release.commit) ||
      !/^[a-f0-9-]{36}$/.test(db) || !/^[a-f0-9]{32}$/.test(kv) ||
      !/^[a-f0-9]{32}$/.test(vault) || vault===kv || (expected===storage&&vaultFor(vault)!==vaultPin) ||
      storageFor(db,kv)!==expected || release.storage!==expected) {
    throw Error('Unknown service, revision or production storage');
  }
  return {
    name:slot==='a'?'wasd-gaming-community':'wasd-gaming-community-b',
    main:'bundle/api.mjs',base_dir:'bundle',compatibility_date:'2026-06-01',
    workers_dev:false,preview_urls:false,no_bundle:true,send_metrics:false,
    assets:{directory:'../build',binding:'ASSETS',run_worker_first:true,html_handling:'none',not_found_handling:'none'},
    observability:{enabled:true,head_sampling_rate:0.05,
      logs:{enabled:true,invocation_logs:false},traces:{enabled:true,head_sampling_rate:0.01}},
    d1_databases:[{binding:'DB',database_name:'wasd-1096243462-data',database_id:db}],
    durable_objects:{bindings:[{name:'SIGNALS',class_name:'PlayerSignals'},{name:'RECOVERY',class_name:'RecoveryCheck'}]},
    migrations:[{tag:'v1-player-signals',new_sqlite_classes:['PlayerSignals']},
      {tag:'v2-recovery-check',new_sqlite_classes:['RecoveryCheck']}],
    kv_namespaces:[{binding:'IMAGES',id:kv},{binding:'VAULT',id:vault}],
    vars:{WASD_TURNSTILE:'1',WASD_SLOT:slot,WASD_RELEASE:JSON.stringify(release)},
  };
}

export function canStage(slot,active,commit) {
  if (active?.source!=='cloudflare' || ![null,'a','b'].includes(active.slot) ||
      (active.slot && active.storage!==storage) || (!active.slot && active.run!==0)) {
    throw Error('Unknown production installation');
  }
  return slot===other(active.slot) && active.commit!==commit;
}

export function matchesCandidate(candidate,expected) {
  return ['slot','commit','digest','backend','assets','storage'].every(k=>candidate?.[k]===expected[k]) &&
    candidate?.schema?.hash===expected.schema.hash && candidate.schema.count===expected.schema.count;
}

export async function waitForBuild(active,release,options={}) {
  const expected={...release,slot:other(active.slot)};
  if (!canStage(expected.slot,active,release.commit)) throw Error('Already deployed');
  const read=options.read??fetch;
  const deadline=Date.now()+(options.timeout??360000);
  do {
    try {
      const r=await read(site+'/_wasd/candidate?commit='+release.commit,{
        redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Cache-Control':'no-cache'},
      });
      if (r.ok && matchesCandidate(await r.json(),expected)) return expected;
    } catch { /* The new static assets and service may still be deploying. */ }
    if (Date.now()>=deadline) break;
    await new Promise(done=>setTimeout(done,5000));
  } while(Date.now()<deadline);
  throw Error('Matching service unavailable. Check Workers Builds. Live release unchanged.');
}

// A candidate can be visible to the runner before all regions can reach it.
// All retryable responses precede publication. The signed D1 plan is immutable.
// A 503 archive_check occurs before migration. Allow one fresh snapshot and full
// restore rehearsal, never a bypass. Unknown outcomes and a changed head stop here.
export async function publishPrepared({checkMain,deliver,wait=ms=>new Promise(done=>setTimeout(done,ms))}) {
  const delays=[5000,15000,30000];
  let retriedArchive=false;
  for (let attempt=0;;attempt++) {
    await checkMain();
    const result=await deliver();
    if (result.ok) return;
    const {error:reason}=await result.json().catch(()=>({})) ?? {};
    const retryArchive=reason==='archive_check' && !retriedArchive;
    if (result.status===503 && attempt<delays.length &&
        (retryArchive || ['database_prepare_failed','backend_unavailable'].includes(reason))) {
      const delay=retryArchive ? 30000 : delays[attempt];
      if (retryArchive) retriedArchive=true;
      console.log('Candidate readiness check failed (' + reason + '). Retrying in ' + delay/1000 + 's.');
      await wait(delay);
      continue;
    }
    if (reason==='existing_data_or_concurrent_publish') {
      throw Error('Cutover blocked. Check for existing external logins, uploads or a concurrent deploy. Migrate existing data before switching.');
    }
    const code=/^[a-z_]{1,48}$/.test(reason) ? reason : 'gateway';
    throw Error('Publication refused (HTTP ' + result.status + ', ' + code + ')');
  }
}
