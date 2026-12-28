import api from './app.mjs';
import embedded from 'wasd:assets';
import { frontend } from './frontend.mjs';
import { endpoint } from './release-format.mjs';
import { deploy } from './releases.mjs';
import { currentPublication } from './publication.mjs';
import { relay } from './bridge.mjs';
import { managed } from './production.mjs';
import { objectEndpoint, storeMedia } from './site-media.mjs';

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === endpoint) return deploy(request, env, embedded);
    if (path === objectEndpoint) return storeMedia(request,env).catch(()=>new Response(null,{status:503}));
    const service = path.startsWith('/api/') || path.startsWith('/media/');
    if (!service && request.method !== 'GET' && request.method !== 'HEAD') return new Response(null,{status:405});
    try {
      // Hashed chunks from the preceding version can finish loading after a swap.
      const active = path.startsWith('/assets/') ? null : await currentPublication(env.DB);
      if (service) {
        if (active?.target && !(managed(active.target) && path.startsWith('/media/'))) {
          return await relay(request,active.target,env);
        }
        return await api.fetch(request,env,ctx);
      }
      const activeFrontend = active?.target || active?.backend === embedded.backend ? active : null;
      return await frontend(path,request.method === 'HEAD',env.BUCKET,embedded,activeFrontend);
    } catch (err) {
      console.error('WASD gateway failed',err.name);
      return Response.json({error:503},{status:503,headers:{'Cache-Control':'no-store','Retry-After':'5'}});
    }
  },
};
