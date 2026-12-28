import { createHash } from 'node:crypto';
import { nextTarget } from '../worker/production.mjs';
import production from './production.json' with {type:'json'};

export const storageFor = uuid =>
  createHash('sha256').update('wasd-1096243462/' + uuid + '/sites-r2').digest('hex');

export function buildsConfig({slot,uuid,commit,contract}, expected=production) {
  if (!['a','b'].includes(slot) || !/^[a-f0-9]{40}$/.test(commit) ||
      !/^[a-f0-9-]{36}$/.test(uuid) || storageFor(uuid)!==expected.storage) {
    throw Error('Unknown slot, commit or D1 identity');
  }
  const {schema,backend,api} = contract;
  const origin = expected.origins[slot==='a'?0:1];
  return {
    name:new URL(origin).hostname.split('.')[0],main:'bundle/api.mjs',base_dir:'bundle',
    compatibility_date:'2026-06-01', workers_dev:true,preview_urls:false,no_bundle:true,send_metrics:false,
    observability:{enabled:true,head_sampling_rate:0.05,
      logs:{enabled:true,invocation_logs:false},traces:{enabled:true,head_sampling_rate:0.01}},
    d1_databases:[{binding:'DB',database_name:'wasd-1096243462-data',database_id:uuid}],
    vars:{WASD_PROJECT:'wasd-1096243462',WASD_COMMIT:commit,WASD_CONTRACT:backend,
      WASD_MEDIA:'sites',WASD_STORAGE:expected.storage,WASD_ORIGIN:origin,WASD_API:api,
      WASD_SCHEMA:schema.hash,WASD_MIGRATIONS:String(schema.count)},
  };
}

export function canStage(origin,active,commit) {
  if (!active || !['github-actions','sites'].includes(active.source)) throw Error('Unknown live version');
  const next = nextTarget(active.target);
  return origin===next.origin && (!active.target || active.commit!==commit);
}

export function matchesCandidate(state,target,commit,data) {
  return state?.commit===commit && state.storage===target.storage &&
    state.backend===data.backend && state.api===data.api;
}

// Cloudflare builds and GitHub checks run independently on the same push.
// An old or incomplete build is never acknowledged on behalf of a newer one.
export async function waitForBuild(active,commit,data,options={}) {
  const target = nextTarget(active.target);
  const read = options.read ?? fetch;
  const deadline = Date.now() + (options.timeout ?? 360000);
  do {
    try {
      const r = await read(target.origin + '/_wasd/candidate?commit=' + commit,{
        redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Cache-Control':'no-cache'},
      });
      if (r.ok && matchesCandidate(await r.json(),target,commit,data)) return target;
    } catch { /* New workers.dev names and versions can take time to propagate. */ }
    if (Date.now()>=deadline) break;
    await new Promise(done=>setTimeout(done,5000));
  } while (Date.now()<deadline);
  throw Error('Matching API artifact unavailable at ' + target.origin + '. Check Cloudflare Workers Builds. Live release unchanged.');
}

// A candidate can be visible to the runner before the gateway can reach it.
// Both errors are returned before publication. The signed D1 plan is immutable
// and safe to replay. Stop on an unknown outcome, a different build or a new head.
export async function publishPrepared({checkMain,deliver,wait=ms=>new Promise(done=>setTimeout(done,ms))}) {
  const delays=[5000,15000,30000];
  for (let attempt=0;;attempt++) {
    await checkMain();
    const result=await deliver();
    if (result.ok) return;
    const {error:reason}=await result.json().catch(()=>({})) ?? {};
    if (result.status===503 && ['database_prepare_failed','backend_unavailable'].includes(reason)
        && attempt<delays.length) {
      const delay=delays[attempt];
      console.log('Candidate readiness check failed (' + reason + '). Retrying in ' + delay/1000 + 's.');
      await wait(delay);
      continue;
    }
    if (reason==='existing_data_or_concurrent_publish') {
      throw Error('Cutover blocked. Check for existing Sites accounts or a concurrent deploy. Migrate existing data before switching.');
    }
    const code=/^[a-z_]{1,48}$/.test(reason) ? reason : 'gateway';
    throw Error('Publication refused (HTTP ' + result.status + ', ' + code + ')');
  }
}
