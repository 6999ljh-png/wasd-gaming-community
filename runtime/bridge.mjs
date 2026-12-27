import { repository, rpc } from './postgres.mjs';

// Build-time adapter for the local Node distribution. The Deno deployment keeps
// the original Supabase imports and the same Hono routes and SQL functions.
let store, call, lookup;
export function connect(database, resolveAccount) {
  store = repository(database);
  call = rpc(database);
  lookup = resolveAccount;
}
export const get = key => store.get(key);
export const set = (key, value) => store.set(key, value);
export const del = key => store.del(key);
export const mget = keys => store.mget(keys);
export const mset = (keys, values) => store.mset(keys, values);
export const mdel = keys => store.mdel(keys);
export const getByPrefix = prefix => store.getByPrefix(prefix);
export function createClient() {
  return {
    rpc: (name, args) => call(name, args),
    auth: {
      async getUser(sessionId) {
        const account = await lookup(sessionId);
        const user = account && { id: account.id, email: account.email, user_metadata: { name: account.name } };
        return { data: { user }, error: user ? null : { message: 'Login required' } };
      },
    },
  };
}
