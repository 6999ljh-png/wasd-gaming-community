// Exercise the real Hono routes in Node. Only external auth, KV transport and Deno.serve are replaced.
// SQL (including locking, permissions, membership and message retention) runs in PostgreSQL via PGlite.
import { openDatabase, repository, rpc } from '../runtime/postgres.mjs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';

export const alice = '11111111-1111-4111-8111-111111111111';
export const bob = '22222222-2222-4222-8222-222222222222';
export const chris = '33333333-3333-4333-8333-333333333333';
export const apiPath = '/make-server-b33c7dce';
const accounts = new Map([[alice, '晴空'], [bob, 'PixelFox'], [chris, 'Nova']]);

export async function createEdge() {
  const migrations = fileURLToPath(new URL('../src/supabase/migrations/', import.meta.url));
  const db = await openDatabase(undefined, migrations);
  const kv = repository(db);
  for (const [id, name] of accounts) {
    await kv.set('user:' + id, {
      id, name, email: id + '@example.test', level: 1, experience: 0, avatar: '',
      stats: { gamesCount: 0, postsCount: 0, commentsCount: 0, likesReceived: 0 },
    });
  }

  const supabase = {
    auth: {
      async signUp({ email, password, options }) {
        if (!email || !password || !options.data.name) throw new Error('Missing signup fields');
        return { data:{ user:null, session:null }, error:null };
      },
      async getUser(token) {
        const name = accounts.get(token);
        return { data: { user: name ? { id: token, email: token + '@example.test', user_metadata: { name } } : null }, error: name ? null : { message: 'Not signed in' } };
      },
    },
    rpc: rpc(db),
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
