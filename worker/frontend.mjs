import { contentType } from './release-format.mjs';
import { decode, objectPath } from './releases.mjs';

const csp = [
  "default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'self'", "object-src 'none'", "img-src 'self' blob: data:",
  "script-src 'self'", "style-src 'self' 'unsafe-inline'", "connect-src 'self'",
].join('; ');

const missing = () => new Response('Not found', {status:404});
const unavailable = () => new Response('Temporarily unavailable', {
  status:503, headers:{'Cache-Control':'no-store', 'Retry-After':'5'},
});

export async function frontend(path, head, bucket, embedded, active) {
  if (path === '/') path = '/index.html';
  const version = path === '/version.json';
  const type = contentType(path);
  if (!type && !version) return missing();
  const chunk = path.startsWith('/assets/');
  let object;
  try {
    // Hashed chunks must remain accessible when a deploy races with page load.
    if (chunk) active = null;
    if (version) {
      const body = active ? {
        source:'github-actions', commit:active.commit, run:active.run, digest:active.digest,
        publishedAt:active.publishedAt, target:active.target,
      } : {source:'sites'};
      return new Response(head ? null : JSON.stringify({...body, backend:active?.backend ?? embedded.backend, schema:active?.schema ?? embedded.schema}), {
        headers:{'Cache-Control':'no-store', 'Content-Type':'application/json; charset=utf-8'},
      });
    }
    const hash = active ? active.hashes[path] : embedded.hashes[path];
    if (!chunk && !hash) return missing();
    if (!embedded.files[path] || hash !== embedded.hashes[path]) {
      object = await bucket.get(objectPath(path, hash));
      if (!object) return chunk ? missing() : unavailable();
    }
  } catch {
    // Never silently pair a different app with a live external database.
    return unavailable();
  }
  const headers = new Headers({
    'Content-Type':type,
    'Cache-Control':chunk ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'strict-origin-when-cross-origin',
    'Permissions-Policy':'microphone=(), camera=(), geolocation=()',
  });
  if (path.endsWith('.html')) headers.set('Content-Security-Policy', csp);
  if (active) headers.set('X-WASD-Commit', active.commit);
  return new Response(head ? null : object?.body ?? decode(embedded.files[path]), {headers});
}
