import { importJWK, SignJWT, jwtVerify } from 'jose';
import { hash, hex } from './db.mjs';
import { site } from './release-format.mjs';
import { managed } from './production.mjs';
import { mediaGrant } from './site-media.mjs';

const originPattern = /^https:\/\/wasd-1096243462-[ab]\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev$/;
const fingerprint = /^[a-f0-9]{64}$/;
export function validTarget(target) {
  if (managed(target)) return true;
  return !!target && typeof target.origin === 'string' && originPattern.test(target.origin) &&
    typeof target.storage === 'string' && fingerprint.test(target.storage);
}

const error = status => Response.json({error:status}, {status, headers:{'Cache-Control':'no-store'}});
const digest = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
const cookie = headers => headers.get('cookie')?.match(/(?:^|;\s*)(__Host-wasd=[a-f0-9]{64})(?:;|$)/)?.[1] || '';
const type = headers => headers.get('content-type') || '';

async function read(request, path) {
  if (!request.body) return null;
  const max = path.startsWith('/api/1/upload/') ? 7*1024*1024 : 48*1024;
  let size = 0;
  const stream = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > max) throw Error('Body limit');
      controller.enqueue(chunk);
    },
  }));
  return new Response(stream).arrayBuffer();
}

async function binding(method, url, headers, body) {
  return hash(JSON.stringify([method, url.pathname, url.search, type(headers), cookie(headers),
    body ? await digest(body) : null]));
}

// Never forward the Sites login cookie, ChatGPT identifiers, email, the incoming
// Authorization header or arbitrary request headers. The API receives a scoped
// player identity and rate-limit key. Their signature covers this request only.
export async function relay(request, target, env, send=fetch) {
  const url = new URL(request.url);
  if (!validTarget(target) || !env.WASD_GATEWAY_JWK) return error(503);
  const unsafe = !['GET','HEAD'].includes(request.method);
  const origin = request.headers.get('origin');
  const source = request.headers.get('sec-fetch-site');
  if ((origin && origin !== url.origin) || source === 'cross-site' ||
      (unsafe && !origin && source !== 'same-origin')) return error(403);
  if (unsafe && request.method !== 'DELETE' && !/^application\/json\b/i.test(type(request.headers))) {
    return error(415);
  }
  let body;
  try { body = await read(request, url.pathname); } catch { return error(413); }
  const headers = new Headers();
  if (type(request.headers)) headers.set('Content-Type', type(request.headers));
  if (cookie(request.headers)) headers.set('Cookie', cookie(request.headers));
  const id = request.headers.get('oai-authenticated-user-id');
  const ip = request.headers.get('cf-connecting-ip');
  const claims = {
    binding:await binding(request.method, url, headers, body),
    player:id ? await hash('dispatch:' + id) : null,
    rate:ip ? await hash('edge:' + ip) : 'unknown',
  };
  const key = await importJWK(JSON.parse(env.WASD_GATEWAY_JWK), 'ES256');
  if (managed(target)) claims.media = await mediaGrant(request.method,url.pathname,key);
  const token = await new SignJWT(claims).setProtectedHeader({alg:'ES256'})
    .setIssuer(site).setAudience(target.origin).setIssuedAt().setExpirationTime('30s').sign(key);
  headers.set('Authorization', 'Bearer ' + token);
  const result = await send(new Request(target.origin + url.pathname + url.search, {
    method:request.method, headers, body, redirect:'manual', signal:AbortSignal.timeout(20000),
  }));
  if (result.status >= 300 && result.status < 400) return error(502);
  const filtered = new Headers();
  for (const name of ['content-type','cache-control','content-security-policy','x-content-type-options',
    'cross-origin-resource-policy','x-wasd-api-commit','retry-after']) {
    if (result.headers.has(name)) filtered.set(name, result.headers.get(name));
  }
  const session = result.headers.get('set-cookie');
  if (session?.startsWith('__Host-wasd=')) filtered.set('Set-Cookie',session);
  return new Response(result.body,{status:result.status,headers:filtered});
}

// The remote Worker has the public verification key only. A direct request to
// workers.dev cannot impersonate the gateway, including with fake OAI headers.
export async function receive(request, publicKey) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([\w.-]{100,3000})$/)?.[1];
  if (!token) return null;
  const url = new URL(request.url);
  const key = await importJWK(publicKey,'ES256');
  const {payload} = await jwtVerify(token,key,{
    algorithms:['ES256'],issuer:site,audience:url.origin,
    requiredClaims:['exp','iat'],maxTokenAge:35,clockTolerance:5,
  });
  const body = await read(request,url.pathname);
  if (payload.binding !== await binding(request.method,url,request.headers,body)) return null;
  const headers = new Headers({'Origin':site});
  if (type(request.headers)) headers.set('Content-Type',type(request.headers));
  if (cookie(request.headers)) headers.set('Cookie',cookie(request.headers));
  return {
    request:new Request(site + url.pathname + url.search,{method:request.method,headers,body}),
    identity:payload.player, rate:payload.rate, media:payload.media,
  };
}
