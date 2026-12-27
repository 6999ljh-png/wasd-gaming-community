import { readFileSync } from 'node:fs';
import { apiPath, createEdge } from '../edge.mjs';

const info = readFileSync(new URL('../../src/utils/supabase/info.tsx', import.meta.url), 'utf8');
const ref = info.match(/projectId\s*=\s*["']([^"']+)/)[1];

// Local browser accounts share the same real Edge handlers and Postgres state.
// Nothing contacts the hosted project. Simulate only the Realtime transport.
export async function gameServer() {
  const { db, serve, request } = await createEdge();
  const subscribers = new Set();
  const pages = new Set();
  const errors = [];
  async function flush() {
    const { rows } = await db.query('select * from wasd_signals');
    for (const client of subscribers) {
      const record = rows.find(row => client.filter.filter === 'user_id=eq.' + row.user_id);
      if (!record || record.version === client.last) continue;
      client.last = record.version;
      client.ws.send(JSON.stringify([client.join, null, client.topic, 'postgres_changes', {
        ids: [1], data: {
          schema: 'public', table: 'wasd_signals', type: 'UPDATE', record,
          columns: Object.keys(record).map(name => ({ name, type: 'text' })), commit_timestamp: new Date().toISOString(),
        },
      }]));
    }
  }

  async function open(browser, userId, { mobile = false, realtime = true, language = 'zh-CN' } = {}) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    pages.add(page);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ ref, userId, language }) => {
      localStorage.setItem('language', language);
      if (userId) localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify({
        access_token: userId, refresh_token: 'local', expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer', user: { id: userId, app_metadata: {}, user_metadata: {} },
      }));
    }, { ref, userId, language });
    await page.routeWebSocket(/.*/, ws => {
      let sub;
      ws.onClose(() => subscribers.delete(sub));
      ws.onMessage(raw => {
        const [join, id, topic, event, payload] = JSON.parse(String(raw));
        const response = {};
        if (event === 'phx_join') {
          const filter = payload.config.postgres_changes?.[0];
          if (filter && realtime && filter.table === 'wasd_signals' && filter.filter === 'user_id=eq.' + userId) {
            sub = { ws, join, topic, filter };
            subscribers.add(sub);
          }
          response.postgres_changes = filter ? [{ ...filter, id: 1 }] : [];
        } else if (event === 'phx_leave') subscribers.delete(sub);
        ws.send(JSON.stringify([join, id, topic, 'phx_reply', { status: 'ok', response }]));
      });
    });
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname !== ref + '.supabase.co' || !url.pathname.startsWith('/functions/v1' + apiPath)) {
        return route.abort();
      }
      const res = await serve(new Request(url.origin + url.pathname.slice('/functions/v1'.length) + url.search, {
        method: req.method(), headers: req.headers(), body: req.postData() ?? undefined,
      }));
      await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
      if (req.method() !== 'GET') await flush();
    });
    await page.goto('/');
    return page;
  }
  async function closePlayers() {
    await Promise.all([...pages].map(page => page.close()));
    pages.clear();
    subscribers.clear();
  }
  return { db, open, errors, request, closePlayers };
}
