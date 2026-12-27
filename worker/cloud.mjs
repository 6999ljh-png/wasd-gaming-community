import api from './app.mjs';
import { receive } from './bridge.mjs';
import publicKey from '../deploy/gateway-public.json' with {type:'json'};

const status = (code, data) => Response.json(data, {status:code, headers:{'Cache-Control':'no-store'}});

export async function cloudFetch(request, env, ctx, key=publicKey) {
  const path = new URL(request.url).pathname;
  if (path === '/_wasd/ready' && request.method === 'GET') {
    try {
      const row = await env.DB.prepare('SELECT COUNT(*) AS applied FROM d1_migrations').first();
      if (row.applied !== Number(env.WASD_MIGRATIONS)) throw Error('Migrations pending');
      await env.DB.prepare('SELECT id FROM players LIMIT 1').first();
      await env.BUCKET.head('wasd/readiness');
      return status(200,{commit:env.WASD_COMMIT, backend:env.WASD_CONTRACT, storage:env.WASD_STORAGE});
    } catch { return status(503,{error:'not_ready'}); }
  }
  if (!path.startsWith('/api/1/') && !path.startsWith('/media/')) return status(404,{error:404});
  const signed = await receive(request,key).catch(() => null);
  if (!signed) return status(403,{error:403});
  const result = await api.fetch(signed.request, {
    DB:env.DB, BUCKET:env.BUCKET, WASD_IDENTITY:signed.identity, WASD_RATE_KEY:signed.rate,
  },ctx);
  const response = new Response(result.body,result);
  response.headers.set('X-WASD-API-Commit',env.WASD_COMMIT);
  return response;
}

export default {fetch:(request,env,ctx) => cloudFetch(request,env,ctx)};
