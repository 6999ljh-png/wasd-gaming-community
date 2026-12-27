import type { Context, Hono } from 'npm:hono@4.13.28';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2.49.8';
import * as kv from './kv_store.tsx';

const games = new Set(['lol', 'valorant', 'apex', 'ow2', 'genshin', 'minecraft', 'cs2', 'dota2']);
const modes = new Set(['casual', 'competitive']);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);

type Action = 'join' | 'status' | 'ready' | 'message' | 'leave';

export function mountMatch(app: Hono, supabase: SupabaseClient) {
  const handle = (action: Action) => async (c: Context) => {
    c.header('Cache-Control', 'no-store');
    const token = c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return c.json({ error: 'Unauthorized' }, 401);

    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) return c.json({ error: 'Unauthorized' }, 401);

    const body = action === 'status' ? c.req.query() : await c.req.json().catch(() => null);
    if (!body || (action !== 'status' || body.ticketId !== undefined) && !isId(body.ticketId)) {
      return c.json({ error: 'Invalid ticket' }, 400);
    }

    const input: Record<string, unknown> = { ticketId: body.ticketId };
    if (action === 'join') {
      const { game, mode, mic } = body;
      if (!games.has(game) || !modes.has(mode) || typeof mic !== 'boolean') {
        return c.json({ error: 'Invalid game, mode or mic' }, 400);
      }
      if (!await kv.get(`user:${user.id}`)) return c.json({ error: 'Profile missing' }, 404);
      Object.assign(input, { game, mode, mic });
    }
    if (action === 'ready' || action === 'message') {
      if (!isId(body.matchId)) return c.json({ error: 'Invalid room ID' }, 400);
      input.matchId = body.matchId;
    }
    if (action === 'ready') {
      const tag = body.gameTag ?? '';
      if (typeof tag !== 'string' || tag.trim().length > 64) {
        return c.json({ error: 'Invalid game ID' }, 400);
      }
      input.gameTag = tag.trim();
    }
    if (action === 'message') {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!isId(body.id) || !text || text.length > 500) {
        return c.json({ error: 'Invalid message' }, 400);
      }
      Object.assign(input, { text, id: body.id });
    }

    const { data, error: dbError } = await supabase.rpc('wasd_duo', { operation: action, actor: user.id, input });
    if (dbError || !data) {
      console.error('Match storage unavailable', dbError?.code);
      return c.json({ error: 'Match service unavailable' }, 503);
    }
    if (data.error) return c.json({ error: data.error }, 409);
    return c.json(data);
  };

  const base = '/make-server-b33c7dce/match';
  app.post(base + '/join', handle('join'));
  app.get(base + '/status', handle('status'));
  app.post(base + '/ready', handle('ready'));
  app.post(base + '/message', handle('message'));
  app.post(base + '/leave', handle('leave'));
}
