import { getCookie } from 'hono/cookie';
import { body, clean, first, hash, id, isId, member, rate, requireThat, rows, stmt } from './db.mjs';
import { accountBatch, appealCookie } from './sessions.mjs';
import { signal } from './live.mjs';

// A banned player has no session. After a successful identity check, allow
// ten minutes to view or appeal exactly this restriction, and nothing else.
async function access(c) {
  const kind=c.req.param('kind'),now=Date.now();
  requireThat(kind==='ban'||kind==='mute');
  const db=c.env.DB;
  if(kind==='mute') {
    const uid=member(c);
    const row=await first(db,`SELECT expires FROM restrictions
      WHERE kind='mute' AND player=? AND expires>?`,uid,now);
    requireThat(row,410);
    return {kind,uid,until:row.expires,proof:null};
  }
  const raw=getCookie(c,appealCookie);
  requireThat(!c.get('user')&&/^[a-f0-9]{64}$/.test(raw||''),410);
  const proof=await hash(raw);
  const grant=await first(db,`SELECT a.player,a.until_time FROM appeal_access a JOIN players p ON p.id=a.player
    JOIN restrictions r ON r.player=p.id AND r.kind='ban' AND r.expires=a.until_time
    WHERE a.proof=? AND a.expires>? AND a.epoch=p.credentials_changed AND r.expires>?`,proof,now,now);
  requireThat(grant,410);
  return {kind,uid:grant.player,until:grant.until_time,proof};
}
async function submit(c) {
  const {uid,kind,until,proof}=await access(c);
  const detail=clean((await body(c)).detail,500),db=c.env.DB,now=Date.now();
  requireThat(detail.length>=5);
  await rate(db,'appeal/'+uid,5,600000);
  const result=await first(db,`INSERT OR IGNORE INTO restriction_appeals(id,player,kind,until_time,detail,created)
    SELECT ?,player,kind,expires,?,? FROM restrictions r
    WHERE r.player=? AND r.kind=? AND r.expires=? AND r.expires>?
    AND ((r.kind='mute' AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND player=r.player AND expires>?))
      OR (r.kind='ban' AND EXISTS(SELECT 1 FROM appeal_access a JOIN players p ON p.id=a.player
        WHERE a.proof=? AND a.player=r.player AND a.until_time=r.expires AND a.epoch=p.credentials_changed AND a.expires>?)))
    RETURNING id`,id(),detail,now,uid,kind,until,now,c.get('token')||'',now,proof,now);
  requireThat(result,409);
  return c.json({created:now});
}

export function mountAppeals(app) {
  app.get('/appeals/:kind',async c=>{
    const {uid,kind,until}=await access(c);
    const appeal=await first(c.env.DB,`SELECT created,reviewed,reply,decision FROM restriction_appeals
      WHERE player=? AND kind=? AND until_time=?`,uid,kind,until);
    return c.json({until,appeal});
  });
  app.post('/appeals/:kind',submit);
  app.get('/appeals',async c=>{
    const list=await rows(c.env.DB,`SELECT id,kind,until_time AS until,created,reply,reviewed,decision
      FROM restriction_appeals WHERE player=? ORDER BY created DESC LIMIT 20`,member(c));
    return c.json({appeals:list});
  });
}

export const openAppeals=(db,now)=>stmt(db,`SELECT a.id,a.player AS subject,p.name,p.avatar,(SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber,a.kind,
    a.until_time AS expires,a.created,a.detail FROM restriction_appeals a
    JOIN restrictions r ON r.player=a.player AND r.kind=a.kind AND r.expires=a.until_time
    JOIN players p ON p.id=r.player WHERE a.reviewed IS NULL AND r.expires>? ORDER BY a.created LIMIT 60`,now);

export function reviewAppeal(unlocked,owner){
  return async c=>{
    const uid=member(c),db=c.env.DB,input=await body(c),now=Date.now();
    const {decision}=input,reply=clean(input.reply,160);
    requireThat(isId(input.id)&&['lift','keep'].includes(decision));
    const item=await first(db,'SELECT player,kind,until_time FROM restriction_appeals WHERE id=? AND reviewed IS NULL',input.id);
    requireThat(item,409);
    const {player,kind,until_time:until}=item;
    requireThat(player!==uid,403);
    const lift=decision==='lift';
    await accountBatch(db,[
      stmt(db,`INSERT INTO moderation_actions(id,moderator,subject,action,reason,created)
        VALUES(?,(${unlocked} AND NOT EXISTS(${owner}) AND EXISTS(
          SELECT 1 FROM restriction_appeals a JOIN restrictions r ON r.player=a.player AND r.kind=a.kind
          WHERE a.id=? AND a.reviewed IS NULL AND r.expires=a.until_time AND r.expires>?
        )),?,?,?,?)`,id(),c.get('token'),uid,now,now,player,input.id,now,player,lift?'un'+kind:'appeal-kept',reply,now),
      stmt(db,`UPDATE restriction_appeals SET decision=?,reply=?,reviewed=?,detail='' WHERE id=?`,
        decision,reply,now,input.id),
      ...(lift?[stmt(db,'DELETE FROM restrictions WHERE player=? AND kind=? AND expires=?',player,kind,until)]:[]),
      ...(lift&&kind==='ban'?[stmt(db,'DELETE FROM appeal_access WHERE player=?',player)]:[])
    ]);
    signal(c,'account',player);
    return c.json({success:true});
  };
}
