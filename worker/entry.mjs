export { RecoveryCheck } from './recovery.mjs';
export { PlayerSignals } from './signal-object.mjs';
import api from './app.mjs';
import { frontend } from './frontend.mjs';
import { deploy } from './releases.mjs';
import { endpoint, site } from './release-format.mjs';
import { plan } from './plan.mjs';

export async function serve(request,env,ctx,key,sql=plan) {
  const {origin,pathname}=new URL(request.url);
  if (origin!==site) return new Response(null,{status:404});
  const release={...JSON.parse(env.WASD_RELEASE),slot:env.WASD_SLOT};
  if (pathname==='/_wasd/candidate' && request.method==='GET') {
    return Response.json(release,{headers:{'Cache-Control':'no-store'}});
  }
  if (pathname===endpoint) return deploy(request,env,release,sql,key);
  if (pathname.startsWith('/api/') || pathname.startsWith('/media/')) {
    const result=await api.fetch(request,env,ctx);
    if(result.status===101) return result;
    const out=new Response(result.body,result);
    out.headers.set('X-WASD-API-Commit',release.commit);
    return out;
  }
  return frontend(request,env,release.commit);
}

export default {fetch:(request,env,ctx)=>serve(request,env,ctx)};
