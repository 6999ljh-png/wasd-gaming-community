// Exercise the real Hono routes in Node. Only external auth, KV transport and Deno.serve are replaced.
// SQL (including locking, permissions, membership and message retention) runs in PostgreSQL via PGlite.
import { PGlite } from '@electric-sql/pglite';
import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';

export const alice = '11111111-1111-4111-8111-111111111111';
export const bob = '22222222-2222-4222-8222-222222222222';
export const chris = '33333333-3333-4333-8333-333333333333';
export const apiPath = '/make-server-b33c7dce';
const accounts = new Map([[alice, '晴空'], [bob, 'PixelFox'], [chris, 'Nova']]);

export async function createEdge() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  const directory = new URL('../src/supabase/migrations/', import.meta.url);
  const migrations = await readdir(directory);
  for (const name of migrations.sort()) {
    if (name.endsWith('.sql')) await db.exec(await readFile(new URL(name, directory), 'utf8'));
  }
  const kv = {
    async get(key) {
      return (await db.query('SELECT value FROM kv_store_b33c7dce WHERE key = $1', [key])).rows[0]?.value;
    },
    async set(key, value) {
      await db.query('INSERT INTO kv_store_b33c7dce VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, JSON.stringify(value)]);
    },
    async del(key) {
      await db.query('DELETE FROM kv_store_b33c7dce WHERE key = $1', [key]);
    },
    async getByPrefix(prefix) {
      return (await db.query('SELECT value FROM kv_store_b33c7dce WHERE starts_with(key, $1)', [prefix])).rows.map(r => r.value);
    },
    async mset(keys, values) { await Promise.all(keys.map((k, i) => kv.set(k, values[i]))); },
    async mget(keys) { return (await Promise.all(keys.map(k => kv.get(k)))).filter(Boolean); },
    async mdel(keys) { await Promise.all(keys.map(k => kv.del(k))); },
  };
  for (const [id, name] of accounts) {
    await kv.set('user:' + id, {
      id, name, email: id + '@example.test', level: 1, experience: 0, avatar: '',
      stats: { gamesCount: 0, postsCount: 0, commentsCount: 0, likesReceived: 0 },
    });
  }

  const supabase = {
    auth: {
      async getUser(token) {
        const name = accounts.get(token);
        return { data: { user: name ? { id: token, email: token + '@example.test', user_metadata: { name } } : null }, error: name ? null : { message: 'Not signed in' } };
      },
    },
    async rpc(name, args) {
      if (name === 'wasd_signal') {
        await db.query('select public.wasd_signal($1, $2)', [args.recipient, args.event_type]);
        return { error: null };
      }
      if (name === 'wasd_react') {
        const result = await db.query('select public.wasd_react($1, $2, $3) as data',
          [args.post_id, args.actor, args.emoji]);
        return { data: result.rows[0].data, error: null };
      }
      if (name === 'wasd_chat') {
        const result = await db.query('select public.wasd_chat($1, $2, $3, $4) as data',
          [args.actor, args.peer, args.request_id, args.body]);
        return { data: result.rows[0].data, error: null };
      }
      if (name !== 'wasd_duo') throw new Error('Unexpected RPC: ' + name);
      const result = await db.query('select public.wasd_duo($1, $2, $3) as data',
        [args.operation, args.actor, JSON.stringify(args.input)]);
      return { data: result.rows[0].data, error: null };
    },
  };

  const { outputFiles } = await build({
    entryPoints: ['src/supabase/functions/make-server-b33c7dce/index.ts'],
    bundle: true, platform: 'node', format: 'cjs', write: false,
    external: ['npm:*', 'jsr:*', './kv_store.tsx'],
  });
  const require = createRequire(import.meta.url);
  let serve;
  const start = compileFunction(outputFiles[0].text, ['require', 'Deno', 'console']);
  start(name => {
    if (name === './kv_store.tsx') return kv;
    if (name.startsWith('jsr:@supabase/supabase-js')) return { createClient: () => supabase };
    return require(name.replace(/^npm:hono@[0-9.]+/, 'hono'));
  }, { env: { get: () => 'local' }, serve: handler => { serve = handler; } },
    { ...console, log: (...args) => { if (args.some(x => x instanceof Error)) console.error(...args); } });
  const request = async (token, path, body, method = body ? 'POST' : 'GET') => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await serve(new Request('http://localhost' + apiPath + path, {
      headers, method, body: body && JSON.stringify(body),
    }));
    const raw = await response.text();
    return { status: response.status, body: response.headers.get('content-type')?.includes('json') ? JSON.parse(raw) : raw };
  };
  return { db, kv, request, serve };
}
