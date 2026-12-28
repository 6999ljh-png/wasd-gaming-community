import { importJWK, SignJWT, jwtVerify } from 'jose';
import { media, isId } from './db.mjs';
import { site } from './release-format.mjs';

export const objectEndpoint = '/api/wasd-objects';
const audience = site + objectEndpoint;
const maxBytes = 5 * 1024 * 1024;
const types = {jpg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp'};

// Only grant an upload a fresh random key. Rollback may remove that same key.
// Only the account closure handler can request bulk removal of player images.
export async function mediaGrant(method, path, key) {
  const upload = method === 'POST' && /^\/api\/1\/upload\/(avatar|post-image)$/.test(path);
  const remove = method === 'DELETE' && path === '/api/1/account';
  if (!upload && !remove) return undefined;
  const uploadId = upload ? crypto.randomUUID() : null;
  const token = await new SignJWT({uploadId,remove}).setProtectedHeader({alg:'ES256'})
    .setIssuer(site).setAudience(audience).setIssuedAt().setExpirationTime('45s').sign(key);
  return {uploadId,token};
}

// The origin retains the R2 binding. The separate account gets a short-lived
// operation ticket, never an R2 key or access to the release files.
export function siteBucket(grant, send=fetch) {
  async function storage(method, body, path) {
    if (!grant?.token) throw Error('No storage ticket');
    const headers = new Headers({Authorization:'Bearer ' + grant.token});
    if (path) headers.set('X-WASD-Object',path);
    const res = await send(new Request(audience,{method,headers,body,redirect:'manual',
      signal:AbortSignal.timeout(12000)}));
    if (res.status !== 204) throw Error('Storage request failed');
  }
  return {
    uploadId:grant?.uploadId,
    put:(path,bytes)=>storage('PUT',bytes,path),
    delete:paths=>storage('DELETE',JSON.stringify(Array.isArray(paths)?paths:[paths])),
  };
}

export async function storeMedia(request,env) {
  const deny = status => new Response(null,{status,headers:{'Cache-Control':'no-store'}});
  const token = request.headers.get('authorization')?.match(/^Bearer ([\w.-]{80,1500})$/)?.[1];
  if (!token || request.headers.has('origin') || request.url !== audience) return deny(403);
  let claims;
  try {
    const {kty,crv,x,y} = JSON.parse(env.WASD_GATEWAY_JWK);
    const pub = await importJWK({kty,crv,x,y},'ES256');
    claims = (await jwtVerify(token,pub,{algorithms:['ES256'],issuer:site,audience,
      requiredClaims:['exp','iat'],maxTokenAge:50,clockTolerance:5})).payload;
  } catch { return deny(403); }
  const own = path=>isId(claims.uploadId) && media(path) &&
    path.startsWith('/media/' + claims.uploadId + '.');
  const length = Number(request.headers.get('content-length'));
  if (request.method==='PUT') {
    const path = request.headers.get('x-wasd-object');
    if (!own(path)) return deny(403);
    if (!Number.isSafeInteger(length) || length<20 || length>maxBytes) return deny(413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength!==length) return deny(400);
    const saved = await env.BUCKET.put(path,bytes,{
      httpMetadata:{contentType:types[path.split('.').at(-1)]},
      onlyIf:new Headers({'If-None-Match':'*'}),
    });
    if (!saved) return deny(409);
  } else if (request.method==='DELETE') {
    if (!Number.isSafeInteger(length) || length<2 || length>49152) return deny(413);
    const paths = await request.json().catch(()=>null);
    if (!Array.isArray(paths) || !paths.length || paths.length>500 ||
        !paths.every(path=>media(path) && (claims.remove===true || own(path)))) return deny(403);
    await env.BUCKET.delete(paths);
  } else return deny(405);
  return deny(204);
}
