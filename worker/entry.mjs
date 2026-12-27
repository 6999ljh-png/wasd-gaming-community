import api from './app.mjs';
import assets from 'wasd:assets';

const csp = [
  "default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'self'", "object-src 'none'", "img-src 'self' blob: data:",
  "script-src 'self'", "style-src 'self' 'unsafe-inline'", "connect-src 'self'",
].join('; ');

function file(path,head){
  const item=assets[path==='/'?'/index.html':path];
  if(!item) return new Response('Not found',{status:404});
  const headers=new Headers({
    'Content-Type':item.type,
    'Cache-Control':path.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin',
    'Permissions-Policy':'microphone=(), camera=(), geolocation=()'
  });
  if(path==='/' || path==='/index.html')headers.set('Content-Security-Policy',csp);
  if(head)return new Response(null,{headers});
  const raw=atob(item.data);
  const data=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i);
  return new Response(data,{headers});
}
export default {
  fetch(request,env,ctx) {
    const path=new URL(request.url).pathname;
    if(path.startsWith('/api/')||path.startsWith('/media/'))return api.fetch(request,env,ctx);
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
    return file(path,request.method==='HEAD');
  }
};
