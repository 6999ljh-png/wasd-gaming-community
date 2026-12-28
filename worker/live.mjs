import { member, rate, requireThat } from './db.mjs';
import { site } from './release-format.mjs';

const channel=(env,uid)=>env.SIGNALS.getByName('player:'+uid);

export async function connectLive(c) {
  requireThat(c.req.header('origin')===site,403);
  requireThat(c.req.method==='GET'&&c.req.header('upgrade')?.toLowerCase()==='websocket',426);
  const uid=member(c);
  requireThat(c.env.SIGNALS,503);
  await rate(c.env.DB,'live/'+uid,30);
  // Build a new internal request. No public URL, cookie or client-supplied
  // identity is passed through to the Durable Object.
  return channel(c.env,uid).fetch('https://signals.internal/connect',{headers:{
    Upgrade:'websocket','X-Player':uid,'X-Session':c.get('token'),'X-Expiry':String(c.get('sessionExpires'))
  }});
}

// Only hints. All reads and permission checks still go through the HTTP API.
// A delivery failure must never turn a committed mutation into a retry.
export function signal(c,topic,...ids) {
  if(!c.env.SIGNALS)return;
  const pending=Promise.allSettled([...new Set(ids.filter(Boolean))]
    .map(async uid=>channel(c.env,uid).notify(topic)));
  c.executionCtx.waitUntil(pending);
}
