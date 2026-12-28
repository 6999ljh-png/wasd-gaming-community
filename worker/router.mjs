// Public Worker. A and B are private Cloudflare service bindings. The D1 row
// chooses a single version for the HTML, the application and its API.
const json = (status,data) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const hidden = () => json(404,{error:404});
const slot = (env,id) => id==='a' ? env.A : env.B;

export async function route(request,env) {
  const {pathname,origin}=new URL(request.url);
  if (origin!==env.WASD_ORIGIN) return hidden();
  const row=await env.DB.prepare('SELECT manifest FROM wasd_publication WHERE id=1').first();
  const active=row ? JSON.parse(row.manifest) : null;
  if (active && !['a','b'].includes(active.slot)) throw Error('Invalid release');
  if (pathname==='/version.json') {
    if (!['GET','HEAD'].includes(request.method)) return hidden();
    return json(200,active || {source:'cloudflare',run:0,slot:null});
  }
  const standby=slot(env,active?.slot==='a'?'b':'a');
  if (pathname.startsWith('/_wasd/')) {
    if ((request.method==='GET' && pathname==='/_wasd/candidate') ||
        (request.method==='POST' && pathname==='/_wasd/activate')) {
      return standby.fetch(request);
    }
    return hidden();
  }
  if (!active) return json(503,{error:'not_published'});
  const next=new Request(request);
  next.headers.delete('authorization');
  next.headers.delete('oai-authenticated-user-id');
  next.headers.set('X-WASD-Client',request.headers.get('cf-connecting-ip') || 'unknown');
  const result=await slot(env,active.slot).fetch(next);
  // A tab opened just before a release can still fetch its hashed JS and CSS.
  if (result.status===404 && request.method==='GET' &&
      /^\/assets\/[a-zA-Z0-9_-]+-[\w-]{8,}\.(js|css)$/.test(pathname)) {
    return standby.fetch(new Request(request.url));
  }
  return result;
}

export default {async fetch(request,env) {
  try {return await route(request,env)}
  catch(error) {
    console.error(JSON.stringify({event:'router_error',type:error.name}));
    return json(503,{error:'unavailable'});
  }
}};
