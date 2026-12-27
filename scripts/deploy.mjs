// Only the production job runs this script. It receives the two tested artifacts
// and an OIDC token bound to the exact release, never a Sites Git credential.
import { appendFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { matchesFile } from './verify-file.mjs';
import { productionCredentials, provision } from '../deploy/cloudflare.mjs';
import { checkHistory, migrations, validate } from '../deploy/migrations.mjs';
import { audience, checkFiles, endpoint, maxBytes, repository, site } from '../worker/release-format.mjs';

const env = process.env;
const commit = env.GITHUB_SHA;
const missing = 'Automatic API and D1 updates require CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (GitHub Actions secrets).';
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

async function activate(bytes, digest) {
  const idURL = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  idURL.searchParams.set('audience', audience(digest));
  const {value: token} = await json(idURL, {
    headers:{Authorization:'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},
  });
  if (!token) throw Error('GitHub did not return an identity token');
  console.log('::add-mask::' + token);
  const result = await request(site + endpoint, {
    method:'POST', body:bytes,
    headers:{'Authorization':'Bearer ' + token, 'Content-Type':'application/json', 'X-WASD-SHA256':digest},
  });
  if (!result.ok) {
    const reason = (await result.json().catch(() => ({}))).error;
    if (reason === 'existing_data_or_concurrent_publish') {
      throw Error('Cutover blocked. Check for existing Sites accounts or a concurrent deploy. Migrate existing data before switching.');
    }
    throw Error('Publication refused (HTTP ' + result.status + ', ' + String(reason || 'gateway').slice(0,40) + ')');
  }
}

async function verify({files, backend, schema, target}, digest, marker) {
  const current = await json(versionURL + '&check=after');
  if (current.commit !== commit || current.digest !== digest || current.backend !== backend ||
      current.schema?.hash !== schema.hash || current.target?.origin !== target?.origin) {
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
    if (!response.ok || !matchesFile(path, original, actual) || (path.endsWith('.html') && !sameCommit)) {
      const offset = actual.findIndex((byte, i) => original[i] !== byte);
      const detail = {status:response.status, size:actual.length, expected:original.length, offset,
        sameCommit, hasMarker:actual.includes(marker), edgeScript:actual.includes('/cdn-cgi/challenge-platform/')};
      throw Error('Live file verification failed for ' + path + ' ' + JSON.stringify(detail));
    }
  }
  const result = await request(healthURL);
  if (!result.ok || (target && result.headers.get('X-WASD-API-Commit') !== commit)) throw Error('Unexpected live API revision');
  const health = await result.json();
  if (health.status !== 'ok' || !health.database || !health.images) throw Error('API health check failed');
  console.log('Verified ' + commit + ' at ' + site + ' (' + Object.keys(files).length + ' files and API)');
  const scope = target ? 'Frontend, API and D1 on Cloudflare' : 'Frontend deployed. API and D1 remain on Sites until Cloudflare is connected.';
  console.log(scope);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
    '### WASD production\n' + scope + '\n\n[Website](' + site + ') · [Release](' + site + '/version.json) · ' + commit + '\n');
}

async function main() {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      !/^[a-f0-9]{40}$/.test(commit) || !env.ACTIONS_ID_TOKEN_REQUEST_URL ||
      !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || !env.GH_TOKEN) throw Error('Requires the production job on main');

  const data = JSON.parse(await readFile('dist/frontend.json','utf8'));
  const {files, backend, schema} = data;
  checkFiles(files);
  const marker = 'name="wasd-revision" content="' + commit + '"';
  if (!Buffer.from(files['/index.html'], 'base64').includes(marker)) throw Error('Unexpected build revision');
  if (data.target || data.api !== sha(await readFile('dist/api.mjs'))) throw Error('Unexpected API artifact');
  const sql = await migrations();
  if (validate(sql).hash !== schema.hash || sql.length !== schema.count) throw Error('Unexpected migration artifact');

  await assertMain();
  const active = await json(versionURL);
  checkHistory(sql, active.schema);
  const auth = productionCredentials(env);
  const run = Number(env.GITHUB_RUN_NUMBER);
  if (active.run > run || (active.run === run && active.commit !== commit)) throw Error('Stale run');
  if (active.run === run) {
    // A rerun after a verification error must not deploy to the other slot.
    if (active.target) data.target = active.target;
  } else if (auth) {
    data.target = await provision({auth,previous:active.target,commit,backend,schema,files:sql});
    await assertMain();
  } else {
    if (active.target || active.backend !== backend) throw Error(missing + ' The previous release remains active.');
    console.log('::notice::' + missing + ' Publishing the compatible frontend only.');
    if ((await json(healthURL)).status !== 'ok') throw Error('API is unavailable, aborting');
  }
  const bytes = Buffer.from(JSON.stringify(data));
  if (bytes.length > maxBytes) throw Error('Release too large');
  const digest = sha(bytes);
  if (active.run !== run) await activate(bytes,digest);
  await verify(data,digest,marker);
}

main().catch(error => {
  console.error('::error::' + error.message.replace(/[\n\r]/g,' '));
  process.exitCode = 1;
});
