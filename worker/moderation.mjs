import {parseWasdNumber} from '../src/utils/wasdNumber.mts';
import {signalStories} from './friend-stories.mjs';
import {mountCuration} from './curation.mjs';
import {chatVisible} from './squad-state.mjs';
import { mountOperations } from './operations.mjs';
import { mountChecks, pendingChecks } from './screen.mjs';
import { mountAppeals, openAppeals, reviewAppeal } from './appeals.mjs';
import { forgetPlayer } from './recent.mjs';
import { signal } from './live.mjs';
import { body,clean,first,id,isId,member,rate,requireThat,rows,run,stmt } from './db.mjs';
import { passwordProof } from './sessions.mjs';
import { collectImages,deletePost } from './images.mjs';
import { evict,visibleTo } from './social.mjs';

const hour=3600000;
const owner=`SELECT l.id FROM account_links l JOIN moderation_owners o ON o.subject=l.subject
  WHERE l.provider='email' AND l.player=?`;
const unlocked=`SELECT s.player FROM sessions s JOIN moderation_sessions m ON m.session=s.token_hash
  JOIN account_links l ON l.id=m.identity AND l.player=s.player
  JOIN moderation_owners o ON o.subject=l.subject
  WHERE l.provider='email' AND s.token_hash=? AND s.player=? AND m.expires>? AND s.expires>?`;
export const ownerEligible=async(db,uid)=>!!await first(db,owner,uid);
const expiry=async c=>{
  const now=Date.now();
  const row=await first(c.env.DB,`SELECT m.expires FROM moderation_sessions m WHERE m.session=?
    AND EXISTS(${unlocked})`,c.get('token'),c.get('token'),member(c),now,now);
  return row?.expires||0;
};

// A moderation report contains a snapshot of precisely the item the reporter
// can see. Never accept a client-supplied author, quote, chat log or media URL.
async function evidenceFor(db,uid,kind,target,room) {
  switch(kind) {
    case 'player':return first(db,"SELECT id AS subject,name||' · '||bio AS evidence FROM players WHERE id=?",target);
    case 'post':return first(db,`SELECT author AS subject,title||char(10)||content||char(10)||video||CASE WHEN poll<>'' THEN char(10)||poll ELSE '' END AS evidence,
      CASE WHEN video LIKE '/media/%.mp4' THEN json_insert(images,'$[#]',video) ELSE images END AS attachments FROM posts WHERE id=?`,target);
    case 'comment':
      if(target.startsWith('news:'))return first(db,`SELECT r.author AS subject,r.content AS evidence,r.topic AS context
        FROM news_replies r WHERE r.id=? AND ${visibleTo('r.author')}`,target,uid,uid);
      return first(db,`SELECT author AS subject,content AS evidence,post AS context,
      CASE WHEN image<>'' THEN json_array(image) ELSE '[]' END AS attachments FROM comments WHERE id=?`,target);
    case 'event':return first(db,`SELECT host AS subject,title||char(10)||description AS evidence FROM events WHERE id=?`,target);
    case 'dm': {
      requireThat(isId(target));
      return first(db,`SELECT sender AS subject,content AS evidence FROM messages
        WHERE recipient=? AND sender=? AND id=?`,uid,room,target);
    }
    case 'room': {
      requireThat(isId(room)&&isId(target));
      return first(db,`SELECT sender AS subject,body AS evidence,room AS context FROM room_messages
        WHERE room=? AND id=? AND sender<>? AND EXISTS(SELECT 1 FROM seats WHERE room=? AND player=?)
        UNION ALL SELECT x.sender,x.body,x.room FROM squad_messages x JOIN squad_members m ON m.room=x.room
        JOIN squads s ON s.id=m.room WHERE m.player=? AND m.heartbeat>? AND s.expires>? AND x.seq>m.since_message
          AND ${chatVisible} AND x.room=? AND x.id=? AND x.sender<>?`,room,target,uid,room,uid,uid,Date.now()-120000,Date.now(),room,target,uid);
    }
    default: requireThat(false);
  }
}
async function report(c) {
  const db=c.env.DB,uid=member(c);
  const {kind,target,reason,note='',room,peer}=await body(c);
  requireThat(typeof target==='string'&&target.length>0&&target.length<=64);
  requireThat(['abuse','spam','fraud','privacy','unsafe','other'].includes(reason));
  if(kind==='dm') requireThat(isId(peer));
  await rate(db,'reports/'+uid,6);
  await rate(db,'reports-day/'+uid,40,24*hour);
  const row=await evidenceFor(db,uid,kind,target,kind==='dm'?peer:room);
  requireThat(row,404);
  requireThat(row.subject!==uid);
  const ticket=id(),now=Date.now();
  const r=await first(db,`INSERT OR IGNORE INTO reports
    (id,reporter,subject,kind,target,reason,note,evidence,attachments,context,created)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
    ticket,uid,row.subject,kind,target,reason,clean(note,300,true),row.evidence.slice(0,24000),
    row.attachments||'[]',row.context||'',now);
  requireThat(r,409);
  return c.json({id:r.id});
}

async function unlock(c) {
  const db=c.env.DB,uid=member(c),sid=c.get('token');
  requireThat(await ownerEligible(db,uid),403);
  const encoded=await passwordProof(c,(await body(c)).password,'admin');
  const now=Date.now(),expires=now+15*60000;
  const result=await first(db,`INSERT OR REPLACE INTO moderation_sessions(session,identity,expires)
    SELECT s.token_hash,l.id,? FROM sessions s JOIN players p ON s.player=p.id
      JOIN account_links l ON l.player=p.id AND l.provider='email'
      JOIN moderation_owners o ON o.subject=l.subject
    WHERE p.id=? AND p.password_hash=? AND s.token_hash=? AND s.expires>? RETURNING expires`,
    expires,uid,encoded,sid,now);
  requireThat(result,403);
  return c.json({expires});
}

async function dashboard(c) {
  const db=c.env.DB,now=Date.now();
  const [count,open,limits,history,appeals,checks]=await db.batch([
    stmt(db,'SELECT count(*) AS n FROM reports WHERE reviewed IS NULL'),
    stmt(db,`SELECT r.id,r.kind,r.subject,p.name,p.avatar,(SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber,r.reason,r.note,r.evidence,r.attachments,r.created
      FROM reports r LEFT JOIN players p ON r.subject=p.id WHERE r.reviewed IS NULL ORDER BY r.created,r.id LIMIT 60`),
    stmt(db,`SELECT r.player AS subject,p.name,p.avatar,(SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber,r.kind,r.expires
      FROM restrictions r JOIN players p ON p.id=r.player WHERE r.expires>? ORDER BY r.expires LIMIT 100`,now),
    stmt(db,`SELECT a.id,a.subject,p.name,(SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber,a.action,a.reason,a.created,a.expires
      FROM moderation_actions a LEFT JOIN players p ON p.id=a.subject ORDER BY a.created DESC LIMIT 40`),
    openAppeals(db,now),pendingChecks(db,now)
  ]);
  return c.json({count:count.results[0].n,open:open.results.map(row=>({...row,attachments:JSON.parse(row.attachments)})),
    restrictions:limits.results,appeals:appeals.results,checks:checks.results,history:history.results,expires:c.get('adminUntil')});
}

const removable=new Set(['post','comment','event','dm','room']);
function removeItem(db,{kind,target,subject,context,reporter}) {
  switch(kind) {
    case 'post':return deletePost(db,target,subject);
    case 'comment':
      if(target.startsWith('news:'))return [stmt(db,'DELETE FROM news_replies WHERE id=? AND author=? AND topic=?',target,subject,context)];
      return [
        stmt(db,`DELETE FROM notices WHERE kind='comment' AND comment_id IS NULL AND actor=? AND target=? AND
          body=(SELECT substr(content,1,100) FROM comments WHERE id=? AND author=?)`,subject,context,target,subject),
        stmt(db,'DELETE FROM comments WHERE id=? AND author=?',target,subject)
      ];
    case 'event':return [
      stmt(db,'DELETE FROM notices WHERE target=?',target),
      stmt(db,'DELETE FROM events WHERE id=? AND host=?',target,subject)
    ];
    case 'dm':return [stmt(db,'DELETE FROM messages WHERE id=? AND sender=? AND recipient=?',target,subject,reporter)];
    case 'room':return [
      stmt(db,'DELETE FROM room_messages WHERE id=? AND sender=? AND room=?',target,subject,context),
      stmt(db,'DELETE FROM squad_messages WHERE id=? AND sender=? AND room=?',target,subject,context)
    ];
    default:requireThat(false);
  }
}

async function decide(c) {
  const db=c.env.DB,uid=member(c),input=await body(c),now=Date.now();
  const {action,reportId,hours,remove=false}=input;
  const reason=clean(input.reason,160);
  requireThat(['resolve','dismiss','remove','mute','ban','unmute','unban'].includes(action));
  requireThat(typeof remove==='boolean'&&(!remove||['ban','mute'].includes(action)));
  let ticket=null;
  if(reportId!=null) {
    requireThat(isId(reportId)&&!['unmute','unban'].includes(action));
    ticket=await first(db,'SELECT * FROM reports WHERE id=? AND reviewed IS NULL',reportId);
    requireThat(ticket,409);
  } else requireThat(['ban','mute','unmute','unban'].includes(action)&&isId(input.subject));
  const subject=ticket?ticket.subject:input.subject;
  const changesUser=!['resolve','dismiss'].includes(action);
  if(changesUser) {
    requireThat(subject&&subject!==uid&&!await ownerEligible(db,subject),403);
    requireThat(await first(db,'SELECT 1 FROM players WHERE id=?',subject),404);
  }
  if(remove||action==='remove')requireThat(ticket&&removable.has(ticket.kind));
  const apply=action==='mute'||action==='ban';
  if(apply) requireThat([1,24,168,720].includes(hours));
  const until=apply?now+hours*hour:null;
  const log=id();
  // Revalidate permission AND the review state in the transaction. The NOT
  // NULL audit column rolls the batch back on an expired or concurrent review.
  const commands=[stmt(db,`INSERT INTO moderation_actions(id,moderator,subject,report,action,reason,created,expires)
    VALUES (?,(${unlocked}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM reports r WHERE r.id=? AND r.reviewed IS NULL AND r.subject IS ?))
      AND (?=0 OR NOT EXISTS(${owner}))),?,?,?,?,?,?)`,
    log,c.get('token'),uid,now,now,reportId??null,reportId??null,subject,+changesUser,subject,
    subject,reportId??null,remove?action+'+remove':action,reason,now,until)];
  if(ticket) {
    commands.push(stmt(db,`UPDATE reports SET decision=?,reviewed=?,evidence='',attachments='[]',note=''
      WHERE id=? AND reviewed IS NULL`,action,now,ticket.id));
    if(remove||action==='remove')commands.push(...removeItem(db,ticket));
  }
  if(apply) {
    commands.push(stmt(db,`INSERT INTO restrictions(player,kind,expires) VALUES(?,?,?)
      ON CONFLICT(player,kind) DO UPDATE SET expires=excluded.expires`,subject,action,until));
    commands.push(stmt(db,`DELETE FROM duo_invites WHERE sender=? OR (recipient=? AND ?='ban') RETURNING sender,recipient`,
      subject,subject,action));
    if(action==='mute') commands.push(
      stmt(db,"UPDATE seats SET tag='',listing=NULL,listed_by=NULL WHERE player=?",subject),
      stmt(db,"UPDATE squad_members SET tag='' WHERE player=?",subject),
      stmt(db,'DELETE FROM squads WHERE owner=?',subject)
    );
    if(action==='ban') commands.push(
      ...evict(db,subject),
      forgetPlayer(db,subject),
      stmt(db,'DELETE FROM sessions WHERE player=?',subject),
      stmt(db,'DELETE FROM friend_requests WHERE sender=? OR recipient=?',subject,subject),
      stmt(db,'DELETE FROM auth_tickets WHERE link_id IN (SELECT id FROM account_links WHERE player=?)',subject),
      stmt(db,'DELETE FROM google_proofs WHERE link_id IN (SELECT id FROM google_links WHERE player=?)',subject)
    );
  }
  if(action==='unmute'||action==='unban')commands.push(
    stmt(db,'DELETE FROM restrictions WHERE player=? AND kind=?',subject,action.slice(2)));
  if(apply||action==='unban'||action==='unmute') {
    const kind=apply?action:action.slice(2);
    commands.push(stmt(db,`UPDATE restriction_appeals SET detail='',reviewed=?,decision='lift' WHERE player=? AND kind=?
      AND reviewed IS NULL AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND kind=? AND expires=until_time)`,
      now,subject,kind,subject,kind));
    if(kind==='ban') commands.push(stmt(db,'DELETE FROM appeal_access WHERE player=?',subject));
  }
  let results;
  try {results=await db.batch(commands);}
  catch(error) {
    requireThat(!/NOT NULL constraint failed: moderation_actions.moderator|FOREIGN KEY constraint failed/i.test(error.message),409);
    throw error;
  }
  if(changesUser)signal(c,'account',subject);
  if(action==='ban'||action==='unban'||(ticket?.kind==='post'&&(remove||action==='remove')))signalStories(c,subject);
  if(apply) {
    const invites=results.flatMap(r=>r.results).filter(r=>r.sender&&r.recipient);
    if(invites.length)signal(c,'party',...invites.flatMap(r=>[r.sender,r.recipient]));
  }
  if(action==='ban'){
    const seats=results.flatMap(r=>r.results).map(r=>r.player).filter(Boolean);
    if(seats.length)signal(c,'match',...seats);
  }
  if(['post','comment'].includes(ticket?.kind)&&(remove||action==='remove'))await collectImages(c.env);
  return c.json({success:true});
}

export function mountModeration(app) {
  mountAppeals(app);
  app.post('/reports',report);
  app.get('/reports',async c=>{
    const uid=member(c);
    const tickets=await rows(c.env.DB,`SELECT id,kind,reason,created,reviewed,
      CASE WHEN reviewed IS NULL THEN 'pending' WHEN decision='dismiss' THEN 'dismissed' ELSE 'handled' END AS status
      FROM reports WHERE reporter=? ORDER BY created DESC LIMIT 30`,uid);
    return c.json({reports:tickets});
  });
  app.get('/admin/session',async c=>{
    const uid=member(c);
    requireThat(await ownerEligible(c.env.DB,uid),403);
    return c.json({expires:await expiry(c)});
  });
  app.post('/admin/session',unlock);
  app.delete('/admin/session',async c=>{
    member(c);
    await run(c.env.DB,'DELETE FROM moderation_sessions WHERE session=?',c.get('token'));
    return c.json({success:true});
  });
  app.use('/admin/*',async(c,next)=>{
    member(c);
    const until=await expiry(c);
    requireThat(until,403);
    c.set('adminUntil',until);
    await next();
  });
  mountOperations(app);
  mountCuration(app,unlocked);
  mountChecks(app,unlocked);
  app.get('/admin/queue',dashboard);
  app.post('/admin/appeals',reviewAppeal(unlocked,owner));
  app.get('/admin/players',async c=>{
    const q=clean(c.req.query('q'),48);
    await rate(c.env.DB,'staff-search/'+member(c),30);
    const number=parseWasdNumber(q);
    const players=await rows(c.env.DB,`SELECT p.id AS subject,p.name,p.avatar,n.number AS wasdNumber
      FROM players p LEFT JOIN wasd_numbers n ON n.player=p.id
      WHERE ${number?'n.number=?':'(p.id=? OR p.name=?)'} AND p.id<>?
        AND NOT EXISTS(SELECT 1 FROM account_links l JOIN moderation_owners o
        ON o.subject=l.subject WHERE l.provider='email' AND l.player=p.id)
      ORDER BY p.created DESC LIMIT 15`,...(number?[number]:[q,q]),member(c));
    return c.json({players});
  });
  app.post('/admin/decision',decide);
}
