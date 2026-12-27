import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

async function start(directory, sample = false) {
  const child = spawn(process.execPath, ['standalone/wasd.mjs', '--port', '0', ...(sample ? ['--sample'] : [])],
    { env: { ...process.env, WASD_DATA_DIR: directory }, stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout });
  const exit = once(child, 'exit');
  for await (const line of lines) {
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!url) continue;
    const request = async (path, data, session = '') => {
      const response = await fetch(url + '/api/1' + path, {
        method: data ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', cookie: session },
        body: data && JSON.stringify(data),
      });
      return { status: response.status, data: await response.json(), session: response.headers.get('set-cookie')?.split(';')[0] };
    };
    return { request, url, async stop() { child.kill('SIGTERM'); await exit; } };
  }
  throw new Error('The standalone server did not start');
}

await mkdir('test-results', { recursive: true });
test('packaged site keeps accounts and posts after restart, supports sign-in and revokes the previous session', async () => {
  const directory = await mkdtemp(resolve('test-results/local-'));
  const credentials = { name: '林野', email: 'user@example.test', password: 'playing-together' };
  let app = await start(directory);
  let saved;
  try {
    assert.match(await (await fetch(app.url)).text(), /name="wasd-mode" content="local"/);
    assert.equal((await app.request('/auth/user')).status, 401);
    const signup = await app.request('/session/signup', credentials);
    assert.equal(signup.status, 200);
    saved = signup.session;
    const me = await app.request('/auth/user', null, saved);
    assert.equal(me.data.user.name, '林野');
    assert.equal((await app.request('/posts', { title: '周五见', content: '一起组队' }, saved)).status, 200);
    assert.equal((await app.request('/session/demo', {})).status, 404);
  } finally { await app.stop(); }
  app = await start(directory);
  try {
    assert.equal((await app.request('/posts')).data.posts[0]?.title, '周五见');
    assert.equal((await app.request('/auth/user', null, saved)).data.user.name, '林野');
    await app.request('/session/logout', {}, saved);
    assert.equal((await app.request('/auth/user', null, saved)).status, 401);
    const signedIn = await app.request('/session/login', credentials);
    assert.equal(signedIn.status, 200);
    assert.notEqual(signedIn.session, saved);
  } finally { await app.stop(); }
});

test('sample profiles are opt-in, and a new browser can use another player slot', async () => {
  const app = await start(await mkdtemp(resolve('test-results/local-')), true);
  try {
    const demo = await app.request('/session/demo', {});
    assert.equal(demo.status, 200);
    assert.ok((await app.request('/posts')).data.posts.length >= 6);
    assert.ok((await app.request('/friends', null, demo.session)).data.friends.length > 0);
    const peer = await fetch(app.url + '/api/2/session/demo', { method: 'POST' });
    assert.equal(peer.status, 200);
    assert.notEqual((await peer.json()).id, demo.data.id);
  } finally { await app.stop(); }
});
test('a second launcher does not open a second database in the same data folder', async () => {
  const directory = await mkdtemp(resolve('test-results/local-'));
  const app = await start(directory);
  try {
    const child = spawn(process.execPath, ['standalone/wasd.mjs','--port','0'],
      { env:{ ...process.env, WASD_DATA_DIR:directory },stdio:['ignore','pipe','pipe'] });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.stderr.on('data', chunk => { text += chunk; });
    const ended = once(child, 'exit');
    const timeout = setTimeout(() => child.kill('SIGTERM'),9000);
    const [code] = await ended;
    clearTimeout(timeout);
    assert.match(text,/WASD 已在运行/);
    assert.equal(code,0);
    assert.equal((await app.request('/health')).data.status,'ok');
  } finally { await app.stop(); }
});
