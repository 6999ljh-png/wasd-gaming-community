import { contentType, site } from './release-format.mjs';

const csp = [
  "default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'self'", "object-src 'none'", "img-src 'self' blob: data:", "media-src 'self' blob:",
  "script-src 'self' https://accounts.google.com/gsi/client https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  `connect-src 'self' wss://${new URL(site).host} https://accounts.google.com/gsi/ https://challenges.cloudflare.com`,
  "frame-src 'self' https://accounts.google.com/gsi/ https://challenges.cloudflare.com",
].join('; ');

const missing = () => new Response('Not found', {status:404});

export async function frontend(request,env,commit) {
  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
  const url=new URL(request.url);
  if (url.pathname==='/') url.pathname='/index.html';
  const type=contentType(url.pathname);
  if (!type) return missing();
  // Only the assets attached to this Worker version can serve public files.
  const response=await env.ASSETS.fetch(new Request(url,{method:request.method}));
  if (!response.ok) return response.status===404 ? missing() : new Response(null,{status:503});
  const headers=new Headers(response.headers);
  headers.set('Content-Type',type);
  headers.set('Cache-Control',url.pathname.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache');
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Referrer-Policy','strict-origin-when-cross-origin');
  headers.set('Permissions-Policy','microphone=(), camera=(), geolocation=()');
  if (url.pathname.endsWith('.html')) {
    headers.set('Content-Security-Policy',csp);
    headers.set('Cross-Origin-Opener-Policy','same-origin-allow-popups');
  }
  headers.set('X-WASD-Commit',commit);
  return new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers});
}
