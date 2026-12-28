import api from './app.mjs';
import { receive } from './bridge.mjs';
import { siteBucket } from './site-media.mjs';
import { migrate } from './managed-db.mjs';
import { managed } from './production.mjs';
import publicKey from '../deploy/gateway-public.json' with {type:'json'};

const status = (code, data) => Response.json(data, {status:code, headers:{'Cache-Control':'no-store'}});
const migrations = typeof __WASD_PLAN === 'undefined' ? [] : __WASD_PLAN;

export async function cloudFetch(request, env, ctx, key=publicKey, plan=migrations, send=fetch) {
  const {pathname:path,origin} = new URL(request.url);
  const isManaged = env.WASD_MEDIA === 'sites';
  const state = {commit:env.WASD_COMMIT, backend:env.WASD_CONTRACT, storage:env.WASD_STORAGE};
  if (isManaged) {
    if (!managed({origin,storage:state.storage}) || origin !== env.WASD_ORIGIN) return status(403,{error:403});
    if (path==='/_wasd/candidate' && request.method==='GET') {
      return status(200,{...state,api:env.WASD_API});
    }
  }
  if (path === '/_wasd/ready' && request.method === 'GET') {
    try {
      const row = await env.DB.prepare('SELECT COUNT(*) AS applied FROM d1_migrations').first();
      if (row.applied < Number(env.WASD_MIGRATIONS)) throw Error('Migrations pending');
      await env.DB.prepare('SELECT id FROM players LIMIT 1').first();
      if (!isManaged) await env.BUCKET.head('wasd/readiness');
      return status(200,state);
    } catch { return status(503,{error:'not_ready'}); }
  }
  const prepare = isManaged && path==='/_wasd/prepare' && request.method==='POST';
  if (!prepare && !path.startsWith('/api/1/') && (isManaged || !path.startsWith('/media/'))) {
    return status(404,{error:404});
  }
  const signed = await receive(request,key).catch(() => null);
  if (!signed) return status(403,{error:403});
  if (prepare) {
    const expected = await signed.request.json().catch(()=>null);
    if (!expected || !plan.length || expected.commit !== state.commit ||
        expected.backend !== state.backend || expected.storage !== state.storage ||
        expected.api !== env.WASD_API || expected.schema?.hash !== env.WASD_SCHEMA ||
        expected.schema?.count !== plan.length || plan.length !== Number(env.WASD_MIGRATIONS)) {
      return status(409,{error:'different_build'});
    }
    try {
      const added = await migrate(env.DB,plan);
      console.log(JSON.stringify({event:'schema_ready',commit:state.commit,added}));
      return new Response(null,{status:204});
    } catch (e) {
      console.error(JSON.stringify({event:'schema_failed',commit:state.commit,type:e.name}));
      return status(503,{error:'migration_failed'});
    }
  }
  const result = await api.fetch(signed.request, {
    DB:env.DB, BUCKET:isManaged ? siteBucket(signed.media,send) : env.BUCKET,
    WASD_IDENTITY:signed.identity, WASD_RATE_KEY:signed.rate,
  },ctx);
  const response = new Response(result.body,result);
  response.headers.set('X-WASD-API-Commit',env.WASD_COMMIT);
  return response;
}

export default {fetch:(request,env,ctx) => cloudFetch(request,env,ctx)};
