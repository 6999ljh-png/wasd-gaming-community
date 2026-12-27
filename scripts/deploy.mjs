// The production job runs this script with Node built-ins only, after CI has
// passed. No dependency install, build hooks or persistent secrets in this job.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { matchesFile } from './verify-file.mjs';
import { audience, checkFiles, endpoint, maxBytes, repository, site } from '../worker/release-format.mjs';

const env = process.env;
const commit = env.GITHUB_SHA;
const needsSites = 'Worker, bindings or migrations changed. Publish this main revision in Sites, then run the workflow again. The running release was left in place.';
const request = (url, options) => fetch(url, {redirect:'error', signal:AbortSignal.timeout(60000), ...options});

async function json(url, options) {
  const response = await request(url, options);
  if (!response.ok) throw Error('GET ' + new URL(url).pathname + ' failed (HTTP ' + response.status + ')');
  return response.json();
}

async function main() {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      !/^[a-f0-9]{40}$/.test(commit) || !env.ACTIONS_ID_TOKEN_REQUEST_URL ||
      !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || !env.GH_TOKEN) throw Error('Requires the production job on main');

  const bytes = await readFile('dist/frontend.json');
  if (bytes.length > maxBytes) throw Error('Release too large');
  const {files, backend} = JSON.parse(bytes);
  checkFiles(files);
  const marker = 'name="wasd-revision" content="' + commit + '"';
  if (!Buffer.from(files['/index.html'], 'base64').includes(marker)) throw Error('Unexpected build revision');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const versionURL = site + '/version.json?run=' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;
  if ((await json(versionURL)).backend !== backend) throw Error(needsSites);
  const healthURL = site + '/api/1/health';
  if ((await json(healthURL)).status !== 'ok') throw Error('API is unavailable, aborting');

  const head = await json('https://api.github.com/repos/' + repository + '/git/ref/heads/main', {
    headers:{Authorization:'Bearer ' + env.GH_TOKEN},
  });
  if (head.object?.sha !== commit) throw Error('main has moved, refusing to deploy an older commit');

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
    if (reason === 'sites_publish_required') throw Error(needsSites);
    throw Error('Publication refused (HTTP ' + result.status + ', ' + String(reason || 'gateway').slice(0,40) + ')');
  }

  const current = await json(versionURL + '&check=after');
  if (current.commit !== commit || current.digest !== digest || current.backend !== backend) {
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
        sameCommit, hasMarker:actual.includes(marker), edgeScript:actual.includes('/cdn-cgi/challenge-platform/'),
        cfParams:actual.includes('window.__CF$cv$params')};
      throw Error('Live file verification failed for ' + path + ' ' + JSON.stringify(detail));
    }
  }
  const health = await json(healthURL);
  if (health.status !== 'ok' || !health.database || !health.images) throw Error('API health check failed');
  console.log('Verified ' + commit + ' at ' + site + ' (' + Object.keys(files).length + ' files and API)');
}

main().catch(error => {
  console.error('::error::' + error.message.replace(/[\n\r]/g, ' '));
  process.exitCode = 1;
});
