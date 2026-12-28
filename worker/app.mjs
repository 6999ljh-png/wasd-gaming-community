import { incident } from './operations.mjs';
import { connectLive } from './live.mjs';
import { mountFactors } from './factors.mjs';
import { mountPasskeys } from './passkeys.mjs';
import { mountUploads } from './uploads.mjs';
import { mountEvents } from './events.mjs';
import { mountForum } from './forum.mjs';
import { mountPlayers } from './players.mjs';
import { mountParty } from './party.mjs';
import { mountMatch } from './match.mjs';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import { mountAuth } from './auth.mjs';
import { mountAccounts } from './accounts.mjs';
import { first, profile, profileQuery, rate, requireThat, rows } from './db.mjs';

import { mountModeration } from './moderation.mjs';
import { enabled, widget } from './challenge.mjs';
import { visibleTo } from './social.mjs';
const root=new Hono();
const app=root.basePath('/api/1');
root.onError((error,c)=>{
  if(error instanceof HTTPException) return c.json({error:error.status},error.status);
  // Do not log URLs, messages, request bodies, SQL bindings or account details.
  console.error('WASD service failed',error.name);
  return c.json({error:503},503);
});
root.notFound(c=>c.json({error:404},404));
root.use('*',async(c,next)=>{
  await next();
  if(c.res.status>=500) {
    const note=incident(c).catch(()=>{});
    try{c.executionCtx.waitUntil(note);}catch{await note;}
  }
});
app.use('*',async(c,next)=>{
  const origin=c.req.header('origin');
  // Only top-level provider returns can cross origins. Each return needs a
  // browser-bound state plus a server-verified assertion from the provider.
  const callback=c.req.method==='GET' && /^\/api\/1\/auth\/(email|steam)\/callback$/.test(c.req.path);
  if (!callback) {
    requireThat(!origin || origin===new URL(c.req.url).origin,403);
    requireThat(c.req.header('sec-fetch-site')!=='cross-site',403);
  }
  if(!['HEAD','GET'].includes(c.req.method)) {
    requireThat(!!origin || c.req.header('sec-fetch-site')==='same-origin',403);
    if(c.req.method!=='DELETE') requireThat(/^application\/json\b/i.test(c.req.header('content-type')||''),415);
  }
  c.header('Cache-Control','private, no-store');
  c.header('X-Content-Type-Options','nosniff');
  await next();
});
app.use('*',async(c,next)=>{
  const maxSize=c.req.path.startsWith('/api/1/upload/') ? 7*1024*1024 : 48*1024;
  return bodyLimit({maxSize,onError:ctx=>ctx.json({error:413},413)})(c,next);
});
app.get('/health',async c=>{
  await Promise.all([
    first(c.env.DB,'SELECT id FROM players LIMIT 1'),
    c.env.IMAGES.get('wasd-readiness'),
  ]);
  return c.json({status:'ok',database:true,images:true});
});
app.get('/auth/challenge',c=>c.json({sitekey:enabled(c.env)?widget:null}));
mountAccounts(app);
app.get('/live',connectLive);
app.use('*',async(c,next)=>{
  if(c.get('user') && !['GET','HEAD'].includes(c.req.method)){
    await rate(c.env.DB,'write/'+c.get('user'),100);
    const path=c.req.path.slice('/api/1'.length);
    if(c.get('muted')&&c.req.method!=='DELETE'&&
      (/^\/(?:posts(?:\/[^/]+\/comments)?|match\/(?:message|invite)|messages\/send|friends\/add|events|users\/[^/]+\/profile)$/.test(path)||
        path.startsWith('/upload/'))) requireThat(false,423);
  }
  await next();
});
mountAuth(app);
mountPasskeys(app);
mountFactors(app);
app.get('/leaderboard',async c=>{
  const uid=c.get('user')||'';
  const leaderboard=(await rows(c.env.DB,profileQuery+' WHERE '+visibleTo('p.id')+
    ' ORDER BY p.created DESC LIMIT 2000',uid,uid)).map(profile);
  return c.json({leaderboard:leaderboard.sort((a,b)=>b.score-a.score)});
});
mountModeration(app);
mountMatch(app);
mountParty(app);
mountPlayers(app);
mountForum(app);
mountEvents(app);
mountUploads(app,root);
export default root;
