import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesFile } from '../scripts/verify-file.mjs';

test('only a single Cloudflare detection tag can differ from the published HTML', () => {
  const head = '<body>WASD 游戏社区';
  const tail = '</body>\n</html>\n';
  const extra = '<script>window.__CF$cv$params={};src="/cdn-cgi/challenge-platform/scripts/jsd/main.js";</script>';
  const check = (value, path='/index.html') => matchesFile(path,Buffer.from(head + tail),Buffer.from(value));
  assert.ok(check(head + tail));
  assert.ok(check(head + extra + tail));
  assert.ok(check(head + extra + tail, '/offline.html'));
  assert.ok(!check(head + extra + tail, '/assets/app.js'));
  assert.ok(!check(head + extra + extra + tail));
  assert.ok(!check(head + '<script>alert(1)</script>' + tail));
  assert.ok(!check(head + extra + '<div></div>' + tail));
  assert.ok(!check('WSAD' + extra + tail));
  assert.ok(!check(head + extra + '</body>'));
  assert.ok(!check('<html><body>Checking your browser' + extra + tail));
});
