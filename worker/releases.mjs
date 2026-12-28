import { createRemoteJWKSet, jwtVerify } from 'jose';
import { activate, currentPublication } from './publication.mjs';
import { relay, validTarget } from './bridge.mjs';
import { managed } from './production.mjs';
import { audience, checkFiles, maxBytes, repository, site } from './release-format.mjs';

const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'));
const ref = 'refs/heads/main';
const workflow = repository + '/.github/workflows/deploy.yml@' + ref;

// Trust a GitHub-hosted job in the exact repository, workflow, branch and
// environment. The short-lived token is bound to the exact bytes of one build.
async function identity(token, digest, key) {
  const {payload: p} = await jwtVerify(token, key, {
    algorithms:['RS256'], issuer, audience:audience(digest), maxTokenAge:300,
    requiredClaims:['exp','iat','nbf'], clockTolerance:5,
  });
  if (p.repository !== repository || p.repository_id !== '1096243462' ||
      p.repository_owner_id !== '243164141' || p.ref !== ref ||
      p.workflow_ref !== workflow || p.workflow_sha !== p.sha ||
      p.environment !== 'production' || p.runner_environment !== 'github-hosted' ||
      !['push', 'workflow_dispatch'].includes(p.event_name) ||
      !/^[0-9a-f]{40}$/.test(p.sha) || !/^[1-9]\d{0,14}$/.test(p.run_number)) {
    throw Error('Unexpected workflow identity');
  }
  return {commit:p.sha, run:Number(p.run_number), digest};
}

const prefix = 'wasd-web/v1/';
export const objectPath = (path, hash) => path.startsWith('/assets/')
  ? prefix + 'chunks' + path : prefix + 'files/' + hash;

export function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const raw = atob(data), bytes = new Uint8Array(raw.length);
  for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function sha256(data) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

async function readPackage(request, digest) {
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    if (length + value.length > maxBytes) {
      await reader.cancel();
      throw Error('Size limit');
    }
    bytes.set(value, length);
    length += value.length;
  }
  const body = bytes.subarray(0, length);
  if (await sha256(body) !== digest) throw Error('Digest mismatch');
  const data = JSON.parse(new TextDecoder().decode(body));
  checkFiles(data.files);
  return data;
}

const absent = () => new Headers({'If-None-Match':'*'});
const reply = (status, result) => Response.json(result, {status, headers:{'Cache-Control':'no-store'}});

async function stage(bucket, embedded, previous, files) {
  const hashes = {};
  for (const [path, data] of Object.entries(files)) {
    const bytes = decode(data);
    const hash = hashes[path] = await sha256(bytes);
    if (embedded.hashes[path] === hash || previous?.hashes[path] === hash) continue;
    // Vite chunk names are immutable, including for players with an old tab.
    if (path.startsWith('/assets/') && embedded.hashes[path]) throw Error('Chunk name collision');
    const name = objectPath(path, hash);
    const stored = await bucket.put(name, bytes, {onlyIf:absent(), customMetadata:{hash}});
    if (!stored && (await bucket.head(name))?.customMetadata?.hash !== hash) throw Error('Chunk mismatch');
  }
  return hashes;
}

export async function deploy(request, env, embedded, key = keys, send = fetch) {
  if (request.method !== 'POST') return reply(405, {error:'method'});
  const auth = request.headers.get('authorization') || '';
  const digest = request.headers.get('x-wasd-sha256') || '';
  if (new URL(request.url).origin !== site || request.headers.has('origin') ||
      !/^Bearer [\w.-]{100,8192}$/.test(auth) || !/^[a-f0-9]{64}$/.test(digest)) {
    return reply(401, {error:'authorization'});
  }
  let release;
  try {
    release = await identity(auth.slice(7), digest, key);
  } catch {
    return reply(403, {error:'identity'});
  }
  if (Number(request.headers.get('content-length')) > maxBytes) return reply(413, {error:'too_large'});
  let data;
  try {
    data = await readPackage(request, digest);
  } catch {
    return reply(400, {error:'invalid_build'});
  }
  const target = data.target;
  if (target && !validTarget(target)) return reply(400,{error:'invalid_service'});
  if (!target && data.backend !== embedded.backend) return reply(409,{error:'cloud_credentials_required'});
  if (!/^[a-f0-9]{64}$/.test(data.backend) || !Number.isSafeInteger(data.schema?.count) ||
      data.schema.count < 1 || !/^[a-f0-9]{64}$/.test(data.schema?.hash)) {
    return reply(400,{error:'invalid_contract'});
  }
  try {
    const previous = await currentPublication(env.DB);
    if (previous && release.run <= previous.run) {
      if (release.run === previous.run && release.commit === previous.commit && digest === previous.digest) {
        return reply(200, release);
      }
      return reply(409, {error:'stale_run'});
    }
    if (previous?.target && (!target || previous.target.storage !== target.storage ||
        previous.target.origin.split('.')[1] !== target.origin.split('.')[1] ||
        previous.target.origin === target.origin)) {
      return reply(409, {error:'storage_or_slot_mismatch'});
    }
    if (target) {
      if (managed(target)) {
        // Only this authenticated release path can sign a migration request.
        // Sites accepts no SQL, scripts or storage credentials from the caller.
        if (!/^[a-f0-9]{64}$/.test(data.api)) return reply(400,{error:'invalid_api'});
        if (previous?.target && !managed(previous.target)) return reply(409,{error:'storage_or_slot_mismatch'});
        await env.BUCKET.head('wasd/readiness');
        const prepared = await relay(new Request(site + '/_wasd/prepare',{
          method:'POST',headers:{Origin:site,'Content-Type':'application/json'},
          body:JSON.stringify({commit:release.commit,backend:data.backend,api:data.api,
            storage:target.storage,schema:data.schema}),
        }),target,env,send);
        if (prepared.status!==204) {
          return reply(503,{error:prepared.status===409?'candidate_mismatch':'database_prepare_failed'});
        }
      }
      // Verify the new slot through the same signed path that players will use.
      const probe = await relay(new Request(site + '/api/1/health'),target,env,send);
      if (!probe.ok || probe.headers.get('X-WASD-API-Commit') !== release.commit) {
        return reply(503,{error:'backend_unavailable'});
      }
      const health = await probe.json();
      if (health.status !== 'ok' || !health.database || !health.images) {
        return reply(503,{error:'backend_unavailable'});
      }
    }
    const hashes = await stage(env.BUCKET, embedded, previous, data.files);
    const active = {...release, hashes, backend:data.backend, schema:data.schema,
      target:target ? {origin:target.origin, storage:target.storage} : null, publishedAt:new Date().toISOString()};
    if (!await activate(env.DB,previous,active)) {
      return reply(409,{error:'existing_data_or_concurrent_publish'});
    }
    return reply(200,release);
  } catch {
    return reply(503,{error:'publication_unavailable'});
  }
}
