import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function openDatabase(location, migrations) {
  const db = new PGlite(location);
  await db.exec('create table if not exists wasd_migrations (name text primary key)');
  const entries = (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort();
  for (const file of ['bootstrap', ...entries]) {
    if ((await db.query('select name from wasd_migrations where name=$1', [file])).rows.length) continue;
    const sql = file === 'bootstrap' ? `
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table wasd_accounts (
        id uuid primary key default gen_random_uuid(), email text unique not null,
        password_hash text, name text not null, sample boolean not null default false
      );
      create table wasd_sessions (
        id text primary key, user_id uuid references wasd_accounts on delete cascade,
        expires timestamptz not null default now() + interval '30 days'
      );
    ` : await readFile(join(migrations, file), 'utf8');
    await db.transaction(async tx => {
      await tx.exec(sql);
      await tx.query('insert into wasd_migrations(name) values($1)', [file]);
    });
  }
  return db;
}

export function repository(db) {
  return {
    async get(key) {
      const res = await db.query('select value from kv_store_b33c7dce where key=$1', [key]);
      return res.rows[0]?.value;
    },
    async set(key, value) {
      await db.query(`insert into kv_store_b33c7dce(key, value) values ($1,$2)
        on conflict (key) do update set value=excluded.value`, [key, JSON.stringify(value)]);
    },
    async del(key) { await db.query('delete from kv_store_b33c7dce where key=$1', [key]); },
    async getByPrefix(prefix) {
      const res = await db.query('select value from kv_store_b33c7dce where starts_with(key,$1)', [prefix]);
      return res.rows.map(row => row.value);
    },
    async mget(keys) {
      const res = await db.query('select value from kv_store_b33c7dce where key=any($1::text[])', [keys]);
      return res.rows.map(row => row.value);
    },
    async mset(keys, values) {
      const pairs = keys.map((key, index) => ({ key, value: values[index] }));
      await db.query(`insert into kv_store_b33c7dce(key,value)
        select key,value from jsonb_to_recordset($1) as records(key text,value jsonb)
        on conflict(key) do update set value=excluded.value`, [JSON.stringify(pairs)]);
    },
    async mdel(keys) { await db.query('delete from kv_store_b33c7dce where key=any($1::text[])', [keys]); },
  };
}

export function rpc(db) {
  const params = {
    wasd_duo: ['operation', 'actor', 'input'],
    wasd_signal: ['recipient', 'event_type'],
    wasd_chat: ['actor', 'peer', 'request_id', 'body'],
    wasd_react: ['post_id', 'actor', 'emoji'],
    wasd_action: ['kind', 'actor', 'item_id', 'payload'],
  };
  return async (name, args) => {
    if (!Object.hasOwn(params, name)) throw new Error('Unknown RPC');
    const keys = params[name];
    const values = keys.map(key => typeof args[key] === 'object' && args[key] !== null
      ? JSON.stringify(args[key]) : args[key]);
    const bindings = keys.map((_, i) => '$' + (i + 1)).join(',');
    const res = await db.query('select public.' + name + '(' + bindings + ') as data', values);
    return { data: res.rows[0].data, error: null };
  };
}
