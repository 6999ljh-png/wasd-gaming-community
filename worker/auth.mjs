import { checkFactor } from './factor-proof.mjs';
import { signal } from './live.mjs';
import { getCookie, setCookie } from 'hono/cookie';
import { body, first, hash, id, member, rate, requireThat, run, stmt } from './db.mjs';
import { confirmGoogle, googleOptions, verifyGoogle } from './google.mjs';
import { clearTicket, linkTable, ticketTable } from './identities.mjs';
import { authorization, verifyIdentity } from './auth-providers.mjs';
import {
  accountBatch, cancelSecond, checkLogin, completeSecond, initialLoginKey, newGoogleProfile, flowCookie, forget, issue, options, passwordProof, random, rotate, ticketCookie
} from './sessions.mjs';

const providerOk=p=>p==='email'||p==='steam';
const validToken=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const flowTime=15*60, ticketTime=10*60;
const sessionOf=c=>c.get('token')||null;
const browserProof=(state,secret)=>hash('wasd-flow:'+state+':'+secret);

async function start(c) {
  const {provider:method,purpose,remember}=await body(c);
  const provider=method==='gmail'?'email':method;
  requireThat(providerOk(provider) && ['login','reset','link'].includes(purpose));
  if(purpose==='link') member(c);
  else requireThat(!c.get('user'),409);
  const db=c.env.DB,now=Date.now(),ip=c.req.header('X-WASD-Client')||'unknown';
  await rate(db,'provider/'+ip,ip==='unknown'?100:20);
  const state=random(),secret=random(),prior=getCookie(c,ticketCookie);
  if(prior) await clearTicket(db,prior);
  await db.batch([
    stmt(db,'DELETE FROM auth_requests WHERE expires<=?',now),
    stmt(db,'DELETE FROM auth_tickets WHERE expires<=?',now),
    stmt(db,'DELETE FROM limits WHERE expires<=?',now),
    stmt(db,`INSERT INTO auth_requests(proof,provider,purpose,session,remember,started,expires,gmail_only)
      VALUES(?,?,?,?,?,?,?,?)`,await browserProof(state,secret),provider,purpose,sessionOf(c),remember===false?0:1,now,now+flowTime*1000,method==='gmail'?1:0)
  ]);
  setCookie(c,flowCookie,secret,{...options,maxAge:flowTime});
  if(prior) forget(c,ticketCookie);
  return c.json({url:await authorization(provider,state,secret)});
}

async function callback(c,provider) {
  c.header('Referrer-Policy','no-referrer');
  const back=result=>c.redirect('/?auth='+result+(c.get('user') && result!=='done'?'#/security':''),303);
  const db=c.env.DB,query=new URL(c.req.url).searchParams;
  const state=query.get('state'),secret=getCookie(c,flowCookie);
  if(!validToken(secret)||!validToken(state)||query.getAll('state').length!==1) return back('expired');
  const flow=await first(db,`DELETE FROM auth_requests WHERE proof=? AND provider=? AND expires>? RETURNING *`,
    await browserProof(state,secret),provider,Date.now());
  if(!flow) return back('expired');
  forget(c,flowCookie);
  if(flow.session!==sessionOf(c)) return back('expired');
  if(query.get('openid.mode')==='cancel' || query.get('error')==='access_denied') return back('cancelled');
  try {
    const identity=await verifyIdentity(flow,query,secret);
    if(flow.gmail_only && !identity.gmail) return back('gmail_required');
    return back(await verified(c,flow,identity));
  } catch {
    // Never log a provider query, code, PIN, ID token or account identifier.
    return back('failed');
  }
}

// Both hosted redirects and Google Identity Services end here. A verified
// identity can only sign in to its own link or create a short-lived ticket.
async function verified(c,flow,{subject,label}) {
  const {provider}=flow, db=c.env.DB;
  const link=await first(db,`SELECT id,player,linked FROM ${linkTable(provider)} WHERE provider=? AND subject=?`,provider,subject);
  if(flow.purpose==='login' && link) {
    try {
      const result=await issue(c,{uid:link.player,link:{id:link.id,provider,started:flow.started},remember:!!flow.remember});
      return result.next||'done';
    } catch(error) {
      if(error.status===423)return 'appeal';
      throw error;
    }
  }
  if(flow.purpose==='link' && link) return link.player===c.get('user')?'already':'conflict';
  if(flow.purpose==='reset' && !link) return 'unbound';
  if(link && link.linked>flow.started) return 'expired';
  const purpose=flow.purpose==='login'?'finish':flow.purpose;
  const ticket=random();
  await run(db,`INSERT INTO ${ticketTable(provider)}(proof,provider,purpose,subject,label,session,link_id,remember,issued,expires)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,await hash(ticket),provider,purpose,subject,label,flow.session,link?.id||null,flow.remember,
    flow.started,Date.now()+ticketTime*1000);
  setCookie(c,ticketCookie,ticket,{...options,maxAge:ticketTime});
  return purpose;
}

async function pending(c,purpose) {
  const raw=getCookie(c,ticketCookie);
  requireThat(validToken(raw),410);
  const proof=await hash(raw),now=Date.now();
  const fields='proof,provider,purpose,subject,label,session,link_id,remember,issued,expires';
  const ticket=await first(c.env.DB,`SELECT ${fields} FROM auth_tickets WHERE proof=? AND expires>?
    UNION ALL SELECT ${fields} FROM google_proofs WHERE proof=? AND expires>? AND subject IS NOT NULL`,proof,now,proof,now);
  requireThat(ticket && (!purpose || ticket.purpose===purpose) && ticket.session===sessionOf(c),410);
  return ticket;
}

async function consume(c,ticket) {
  const taken=await first(c.env.DB,`DELETE FROM ${ticketTable(ticket.provider)} WHERE proof=? AND expires>? RETURNING proof`,ticket.proof,Date.now());
  requireThat(taken,410);
  forget(c,ticketCookie);
}

function bindIdentity(c,ticket,uid,encoded) {
  // One identity per provider per player. Neither an email-looking login name
  // nor a matching profile name is proof of ownership.
  const guard=ticket.session ? ' AND EXISTS (SELECT 1 FROM sessions WHERE player=players.id AND token_hash=? AND expires>?)':'';
  return stmt(c.env.DB,`INSERT INTO ${linkTable(ticket.provider)}(id,player,provider,subject,label,linked)
      VALUES(?,(SELECT id FROM players WHERE id=? AND password_hash=?${guard}),?,?,?,?)`,
    id(),uid,encoded,...(ticket.session?[ticket.session,Date.now()]:[]),
    ticket.provider,ticket.subject,ticket.label,Date.now());
}

async function finish(c) {
  const ticket=await pending(c,'finish'),input=await body(c);
  requireThat(typeof input.create==='boolean');
  const quick=input.quick===true;
  if(quick)requireThat(ticket.provider==='google'&&input.create&&!input.password&&!input.email);
  const {uid,encoded,insert,key}=quick?await newGoogleProfile(c,input):await checkLogin(c,input,input.create);
  if(insert&&!quick) {
    const taken=await first(c.env.DB,'SELECT 1 AS used FROM players WHERE login_key=?',key);
    requireThat(!taken,409);
  }
  const approved=insert?null:await checkFactor(c,uid,input.code);
  await consume(c,ticket);
  const statements=insert?[insert]:[];
  statements.push(bindIdentity(c,ticket,uid,encoded));
  return c.json(await issue(c,{uid,encoded,signup:!!insert,finish:true,approved,remember:!!ticket.remember},statements));
}

async function reset(c) {
  const ticket=await pending(c,'reset'),{password,username,code}=await body(c);
  requireThat(typeof password==='string' && password.length>=8 && password.length<=128);
  const owner=await first(c.env.DB,`SELECT p.id,p.password_hash,p.password_enabled FROM ${linkTable(ticket.provider)} a JOIN players p ON p.id=a.player
    WHERE a.id=? AND a.subject=? AND a.provider=? AND p.credentials_changed<=?`,ticket.link_id,ticket.subject,ticket.provider,ticket.issued);
  requireThat(owner,410);
  const loginKey=owner.password_enabled?null:await initialLoginKey(c.env.DB,username);
  const approved=await checkFactor(c,owner.id,code);
  await consume(c,ticket);
  return c.json(await rotate(c,{approved,uid:owner.id,previous:owner.password_hash,password,loginKey,recovery:ticket,remember:!!ticket.remember}));
}

async function link(c) {
  const uid=member(c),ticket=await pending(c,'link');
  const encoded=await passwordProof(c,(await body(c)).password);
  await consume(c,ticket);
  await accountBatch(c.env.DB,[bindIdentity(c,ticket,uid,encoded)]);
  return c.json({success:true});
}

async function unlink(c) {
  const uid=member(c),db=c.env.DB,{provider,password}=await body(c);
  requireThat(providerOk(provider)||provider==='google');
  const encoded=await passwordProof(c,password);
  const token=sessionOf(c);
  const [removed]=await db.batch([
    stmt(db,`DELETE FROM ${linkTable(provider)} WHERE player=? AND provider=? AND EXISTS (
      SELECT 1 FROM players p JOIN sessions s ON s.player=p.id WHERE p.id=? AND p.password_hash=? AND s.token_hash=? AND s.expires>?
      ) RETURNING id`,uid,provider,uid,encoded,token,Date.now()),
    stmt(db,'DELETE FROM sessions WHERE player=? AND token_hash<>? AND changes()>0',uid,token)
  ]);
  requireThat(removed.results.length,409);
  signal(c,'account',uid);
  return c.json({success:true});
}

export function mountAuth(app) {
  app.post('/auth/start',start);
  app.post('/auth/google/options',googleOptions);
  app.post('/auth/google/verify',async c=>{
    const {flow,identity}=await verifyGoogle(c);
    if(flow.approval)return confirmGoogle(c,flow,identity);
    const prior=getCookie(c,ticketCookie);
    if(prior) await clearTicket(c.env.DB,prior);
    return c.json({result:await verified(c,flow,identity)});
  });
  app.get('/auth/email/callback',c=>callback(c,'email'));
  app.get('/auth/steam/callback',c=>callback(c,'steam'));
  app.get('/auth/pending',async c=>{
    const {provider,purpose,label,expires,link_id}=await pending(c);
    const needsUsername=purpose==='reset'&&!!await first(c.env.DB,`SELECT 1 FROM ${linkTable(provider)} l
      JOIN players p ON p.id=l.player WHERE l.id=? AND p.password_enabled=0`,link_id);
    return c.json({provider,purpose,label,expires,needsUsername});
  });
  app.post('/auth/cancel',async c=>{
    await cancelSecond(c);
    const raw=getCookie(c,ticketCookie);
    if(validToken(raw)) await clearTicket(c.env.DB,raw);
    forget(c,ticketCookie);
    return c.json({success:true});
  });
  app.post('/session/second',completeSecond);
  app.post('/session/finish',finish);
  app.post('/session/reset',reset);
  app.post('/security/link',link);
  app.post('/security/unlink',unlink);
}
