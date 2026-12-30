import { createRemoteJWKSet, jwtVerify } from 'jose';
import { indexHistory } from './post-search.mjs';
import { archive, checkBinding, vaultReady } from './vault.mjs';
import { factorReady } from './factor-proof.mjs';
import { activate, currentPublication } from './publication.mjs';
import { migrate } from './managed-db.mjs';
import { backfillNumbers } from './wasd-numbers.mjs';
import { audience, repository, site, other, storage } from './release-format.mjs';

const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'));
const ref = 'refs/heads/main';
const workflow = repository + '/.github/workflows/deploy.yml@' + ref;

// Trust a GitHub-hosted job in the exact repository, workflow, branch and
// environment. The short-lived token is bound to the exact bytes of one build.
async function identity(token, release, key) {
  const {payload: p} = await jwtVerify(token, key, {
    algorithms:['RS256'], issuer, audience:audience(release), maxTokenAge:300,
    requiredClaims:['exp','iat','nbf'], clockTolerance:5,
  });
  if (p.sha !== release.commit || p.repository !== repository || p.repository_id !== '1096243462' ||
      p.repository_owner_id !== '243164141' || p.ref !== ref ||
      p.workflow_ref !== workflow || p.workflow_sha !== p.sha ||
      p.environment !== 'production' || p.runner_environment !== 'github-hosted' ||
      !['push', 'workflow_dispatch'].includes(p.event_name) ||
      !/^[0-9a-f]{40}$/.test(p.sha) || !/^[1-9]\d{0,14}$/.test(p.run_number)) {
    throw Error('Unexpected workflow identity');
  }
  return Number(p.run_number);
}

const reply=(status,data)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

// This handler only runs on the inactive service. The job presents an OIDC
// token for the baked-in bundle and slot. No file, SQL or URL is accepted.
export async function deploy(request,env,release,plan,key=keys) {
  if(request.method!=='POST') return reply(405,{error:'method'});
  const token=request.headers.get('authorization')?.match(/^Bearer ([\w.-]{100,8192})$/)?.[1];
  if (!token || request.headers.has('origin') || new URL(request.url).origin!==site) {
    return reply(401,{error:'authorization'});
  }
  let run;
  try { run=await identity(token,release,key); }
  catch { return reply(403,{error:'identity'}); }
  const previous=await currentPublication(env.DB);
  if (previous && run<=previous.run) return reply(409,{error:'stale_run'});
  if (!plan?.length || plan.length!==release.schema?.count || release.storage!==storage ||
      (previous && previous.storage!==release.storage) || other(previous?.slot)!==release.slot) {
    return reply(409,{error:'candidate_mismatch'});
  }
  try {
    if(env.WASD_TURNSTILE==='1'&&!env.TURNSTILE_SECRET)return reply(503,{error:'challenge_configuration'});
    if(env.WASD_TURNSTILE==='1'&&(!factorReady(env)||!vaultReady(env)))return reply(503,{error:'guard_configuration'});
    const index=await env.ASSETS.fetch(site+'/index.html');
    if (!index.ok || !(await index.text()).includes('name="wasd-revision" content="'+release.commit+'"')) {
      return reply(409,{error:'candidate_mismatch'});
    }
    await env.IMAGES.get('wasd-readiness');
  } catch { return reply(503,{error:'backend_unavailable'}); }
  if(vaultReady(env)&&factorReady(env)){
    try{await checkBinding(env);}
    catch{return reply(503,{error:'guard_binding'});}
  }
  if(previous&&vaultReady(env)) {
    try {
      await archive(env,'release',previous.commit);
      console.log(JSON.stringify({event:'restore_verified'}));
    } catch(error) {
      const labels=['archive_configuration','archive_capacity','archive_scope','archive_check',
        'archive_schema','archive_measure','archive_read','archive_rehearsal','archive_storage'];
      const reason=labels.includes(error.message)?error.message:'archive_failed';
      console.error(JSON.stringify({event:reason}));
      return reply(503,{error:reason});
    }
  }
  try {
    const added=await migrate(env.DB,plan);
    if(vaultReady(env)&&factorReady(env))await checkBinding(env,true);
    await indexHistory(env.DB);
    await backfillNumbers(env.DB);
    await env.DB.prepare('SELECT id FROM players LIMIT 1').first();
    await env.DB.prepare('SELECT path FROM image_cleanup LIMIT 1').first();
    console.log(JSON.stringify({event:'schema_ready',commit:release.commit,added}));
  } catch (error) {
    console.error(JSON.stringify({event:'migration_failed',type:error.name}));
    return reply(503,{error:'database_prepare_failed'});
  }
  const next={source:'cloudflare',...release,run,publishedAt:new Date().toISOString()};
  if (!await activate(env.DB,previous,next,site)) return reply(409,{error:'existing_data_or_concurrent_publish'});
  return reply(200,next);
}
