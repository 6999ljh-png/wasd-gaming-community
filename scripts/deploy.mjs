// Only the production job runs this script. It receives the two tested artifacts
// and an OIDC token scoped to the exact Cloudflare bundle and service.
import { appendFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { matchesFile } from './verify-file.mjs';
import { waitForBuild, publishPrepared, matchesCandidate } from '../deploy/builds.mjs';
import { checkHistory, migrations, validate } from '../deploy/migrations.mjs';
import { audience, checkFiles, endpoint, repository, site, storage } from '../worker/release-format.mjs';

const env = process.env;
const commit = env.GITHUB_SHA;
const request = (url, options) => fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000),...options});
const sha = data => createHash('sha256').update(data).digest('hex');
const versionURL = site + '/version.json?run=' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;
const healthURL = site + '/api/1/health';

async function json(url, options) {
  const response = await request(url,options);
  if (!response.ok) throw Error('GET ' + new URL(url).pathname + ' failed (HTTP ' + response.status + ')');
  return response.json();
}

async function assertMain() {
  const head = await json('https://api.github.com/repos/' + repository + '/git/ref/heads/main', {
    headers:{Authorization:'Bearer ' + env.GH_TOKEN},
  });
  if (head.object?.sha !== commit) throw Error('main has moved, refusing to deploy an older commit');
}

async function deliver(release) {
  const idURL = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  idURL.searchParams.set('audience', audience(release));
  const {value: token} = await json(idURL, {
    headers:{Authorization:'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},
  });
  if (!token) throw Error('GitHub did not return an identity token');
  console.log('::add-mask::' + token);
  return request(site + endpoint, {
    method:'POST',
    headers:{'Authorization':'Bearer ' + token},
  });
}

async function verify(files, release, marker) {
  const current = await json(versionURL + '&check=after');
  if (current.source!=='cloudflare' || !matchesCandidate(current,release)) {
    throw Error('Published version does not match this build');
  }
  for (const [path, expected] of Object.entries(files)) {
    const url = site + (path === '/index.html' ? '/' : path) + '?verify=' + commit;
    const response = await request(url, {headers:{
      'Cache-Control':'no-cache, no-transform', 'Accept-Encoding':'identity',
      'User-Agent':'WASD-Release-Check/1.0',
    }});
    const actual = Buffer.from(await response.arrayBuffer());
    const original = Buffer.from(expected, 'base64');
    const sameCommit = response.headers.get('x-wasd-commit') === commit;
    if (!response.ok || !matchesFile(path, original, actual) || !sameCommit) {
      const offset = actual.findIndex((byte, i) => original[i] !== byte);
      const detail = {status:response.status, size:actual.length, expected:original.length, offset,
        sameCommit, hasMarker:actual.includes(marker), edgeScript:actual.includes('/cdn-cgi/challenge-platform/')};
      throw Error('Live file verification failed for ' + path + ' ' + JSON.stringify(detail));
    }
  }
  const result = await request(healthURL);
  if (!result.ok || result.headers.get('X-WASD-API-Commit') !== commit) throw Error('Unexpected live API revision');
  const health = await result.json();
  if (health.status !== 'ok' || !health.database || !health.images) throw Error('API health check failed');
  const guest=await request(site+'/api/1/session');
  const session=await guest.json();
  if (!guest.ok || guest.headers.get('X-WASD-API-Commit')!==commit ||
      session.id!==null || guest.headers.has('set-cookie')) throw Error('Unexpected anonymous session');
  console.log('Verified ' + commit + ' at ' + site + ' (' + Object.keys(files).length + ' files and API)');
  const scope = 'Cloudflare Workers, Static Assets, D1 and KV verified against main.';
  console.log(scope);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
    '### WASD production\n' + scope + '\n\n[Website](' + site + ') · [Release](' + site + '/version.json) · ' + commit + '\n');
}

async function main() {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      !/^[a-f0-9]{40}$/.test(commit) || !env.ACTIONS_ID_TOKEN_REQUEST_URL ||
      !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || !env.GH_TOKEN) throw Error('Requires the production job on main');

  const data = JSON.parse(await readFile('dist/frontend.json','utf8'));
  const {files,release}=data;
  checkFiles(files);
  const marker='name="wasd-revision" content="'+commit+'"';
  const {digest,...contract}=release;
  if (release.commit!==commit || release.storage!==storage ||
      !Buffer.from(files['/index.html'],'base64').includes(marker) ||
      release.assets!==sha(JSON.stringify(files)) || digest!==sha(JSON.stringify(contract)) ||
      release.backend!==sha(await readFile('dist/api.mjs'))) throw Error('Unexpected build artifact');
  const sql=await migrations();
  if (validate(sql).hash!==release.schema.hash || sql.length!==release.schema.count) {
    throw Error('Unexpected migration artifact');
  }
  await assertMain();
  const active=await json(versionURL);
  if (active.run!==0) checkHistory(sql,active.schema);
  const run=Number(env.GITHUB_RUN_NUMBER);
  if (active.run>run || (active.run===run && active.commit!==commit)) throw Error('Stale run');
  if (active.commit===commit) {
    await verify(files,{...release,slot:active.slot},marker);
    return;
  }
  console.log('Waiting for Cloudflare to stage the frontend and API on the inactive Worker.');
  const expected=await waitForBuild(active,release);
  await publishPrepared({checkMain:assertMain,deliver:()=>deliver(expected)});
  await verify(files,expected,marker);
}

main().catch(error => {
  console.error('::error::' + error.message.replace(/[\n\r]/g,' '));
  process.exitCode = 1;
});
