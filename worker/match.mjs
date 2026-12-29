import {learnMatch} from './feed-interest.mjs';
import {mountNights} from './match-night.mjs';
import {rankCode,seatRank} from './duo-ranks.mjs';
import {alertWatcher,claimPair,gameChoices} from './duo-selection.mjs';
import {sampleStart,sampleMatched,sampleReady} from './duo-metrics.mjs';
import {pushKey,subscription,sendAlert} from './duo-push.mjs';
import {rulesFor} from './game-rules.mjs';
import {mountFeedback} from './feedback.mjs';
import { clearSquads } from './squad-state.mjs';
import { mountRecent, rememberPair, recentWindow } from './recent.mjs';
import { signal } from './live.mjs';
import { clearStale, validateSearch } from './seats.mjs';
import { allowListing, mountBoard } from './board.mjs';
import { body, clean, id, isId, iso, member, rate, requireThat, stmt } from './db.mjs';

export function mountMatch(app) {
  app.post('/match/push-key',pushKey);
  mountNights(app);
  mountRecent(app);
  mountFeedback(app);
  mountBoard(app);
  const handle = action => async c => {
    const db=c.env.DB, uid=member(c), now=Date.now();
    const input=action==='status'?c.req.query():await body(c);
    const {ticketId:ticket, matchId:match} = input;
    requireThat(isId(ticket));
    const sql=(query,...args)=>stmt(db,query,...args);
    const commands=[];
    if(action==='join' || action==='leave') {
      commands.push(sql('DELETE FROM closed_seats WHERE expires<=?',now));
    }
    commands.push(...clearStale(db,now));
    if(action==='handoff'){
      // Only surrender a still-searching seat. If a match arrived while the
      // confirmation was open the new room wins and the client must refresh.
      const changes=await db.batch([...commands,
        sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires) SELECT ticket,? FROM seats
          WHERE ticket=? AND player=? AND room IS NULL`,now+120000,ticket,uid),
        sql('DELETE FROM seats WHERE ticket=? AND player=? AND room IS NULL RETURNING ticket',ticket,uid)]);
      requireThat(changes.at(-1).results.length,409);
      signal(c,'match',uid);
      return c.json({status:'idle'});
    }
    if(action==='leave') {
      const selector=`player IN (SELECT player FROM seats WHERE player=? AND ticket=?)
        OR room=(SELECT room FROM seats WHERE player=? AND ticket=?)`;
      commands.push(
        sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires)
          SELECT ticket,? FROM seats WHERE `+selector,now+120000,uid,ticket,uid,ticket),
        sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires)
          SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM seats WHERE ticket=? AND player<>?)`,
          ticket,now+120000,ticket,uid),
        sql('DELETE FROM seats WHERE '+selector+' RETURNING player',uid,ticket,uid,ticket)
      );
      const changes=await db.batch(commands);
      const left=changes.at(-1).results;
      if(left.length)signal(c,'match',...left.map(row=>row.player));
      return c.json({status:'idle'});
    }
    let joined=-1;
    if(action==='join') {
      const {game,mode,mic,region='any',skill=0,sameMic=false,listed=false,style='any',language='any'}=input;
      validateSearch(input);
      const {tier,sameRank}=await seatRank(db,uid,input);
      const extra=await gameChoices(db,uid,input);
      const sample=id();
      await allowListing(c,listed);
      commands.push(...clearSquads(db,now));
      joined=commands.length;
      commands.push(sql(`INSERT OR IGNORE INTO seats(player,ticket,game,mode,mic,joined,heartbeat,region,skill,same_mic,style,language,listing,listed_by,rules,tier,same_rank,extra_games,sample)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM closed_seats WHERE ticket=?)
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND (kind='ban' OR ?=1) AND expires>?)
          AND NOT EXISTS(SELECT 1 FROM squad_members WHERE player=?)
          AND NOT EXISTS(SELECT 1 FROM duo_invites WHERE sender=? AND expires>?)
          AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND player=? AND expires>?)`,
        uid,ticket,game,mode,+mic,now,now,region,skill,+sameMic,style,language,listed?id():null,listed?c.get('token'):null,rulesFor(game,input.rules),tier,+sameRank,extra,sample,
        ticket,uid,+listed,now,uid,uid,now,c.get('token'),uid,now));
      // Choosing the public queue withdraws outstanding incoming requests.
      commands.push(sql(`DELETE FROM duo_invites WHERE recipient=? AND changes()>0 RETURNING sender`,uid),
        sql(`DELETE FROM squad_invites WHERE recipient=? AND EXISTS (
          SELECT 1 FROM seats WHERE player=? AND ticket=?) RETURNING sender`,uid,uid,ticket),
        ...sampleStart(db,sample,now,input.community===true,input.news,input.newsGame),...learnMatch(db,uid,sample,now));
    }
    const switchIndex=commands.length;
    if(action==='watch'){
      requireThat([15,30,60].includes(input.minutes));
      const box=await subscription(c.env,ticket,input.push);
      const until=Math.min(now+input.minutes*60000,c.get('sessionExpires'));
      requireThat(until>now,401);
      commands.push(sql(`UPDATE seats SET watch_from=?,watch_until=?,watch_session=?,push_box=?,
          listing=NULL,listed_by=NULL,alert_at=NULL,alert_game=NULL,alert_source=NULL
        WHERE player=? AND ticket=? AND room IS NULL AND watch_until IS NULL
          AND EXISTS(SELECT 1 FROM sessions WHERE player=? AND token_hash=? AND expires>=?) RETURNING player`,
        now,until,c.get('token'),box,uid,ticket,uid,c.get('token'),until),
        sql(`UPDATE duo_samples SET watched=1 WHERE sample IN (
          SELECT sample FROM seats WHERE player=? AND ticket=? AND watch_until IS NOT NULL)`,uid,ticket));
    }
    if(action==='wake'){
      requireThat(Number.isSafeInteger(input.watchUntil)&&input.watchUntil>now,409);
      commands.push(sql(`UPDATE seats SET joined=joined+(?-watch_from),heartbeat=?,watch_from=NULL,
          watch_until=NULL,watch_session=NULL,push_box=NULL,alert_at=NULL,alert_game=NULL,alert_source=NULL
        WHERE player=? AND ticket=? AND room IS NULL AND watch_until=? RETURNING player`,
        now,now,uid,ticket,input.watchUntil));
    }
    const pairing=['join','status','wake'].includes(action)?commands.length:-1;
    if(pairing!==-1){
      const room=id();
      commands.push(claimPair(db,uid,ticket,now,room),sampleMatched(db,room,now),
        alertWatcher(db,uid,ticket,now));
    }
    if (action==='ready' || action==='message') requireThat(isId(match));
    const updateIndex=commands.length;
    if(action==='listing'){
      await allowListing(c,input.listed);
      // Republishing after a withdrawal issues a fresh id. Retrying the same
      // action on the original session keeps an existing card stable.
      commands.push(input.listed
        ? sql(`UPDATE seats SET listing=CASE WHEN listed_by=? AND listing IS NOT NULL THEN listing ELSE ? END,
              listed_by=? WHERE player=? AND ticket=? AND room IS NULL AND watch_until IS NULL
              AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND player=? AND expires>?)
              AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?)`,
            c.get('token'),id(),c.get('token'),uid,ticket,c.get('token'),uid,now,uid,now)
        : sql('UPDATE seats SET listing=NULL,listed_by=NULL WHERE player=? AND ticket=? AND room IS NULL',uid,ticket));
    }
    if (action==='ready') {
      const tag=clean(input.gameTag??'',64,true);
      const {remember=false}=input;
      requireThat(typeof remember==='boolean');
      requireThat(!tag||!c.get('muted'),423);
      commands.push(
        sql(`UPDATE seats SET ready=1,tag=?,keep_recent=? AND
          EXISTS(SELECT 1 FROM players WHERE id=seats.player AND remember_teammates=1)
          WHERE player=? AND ticket=? AND room=? AND ready=0`,tag,+remember,uid,ticket,match),
        sql(`UPDATE seats SET deadline=NULL WHERE changes()=1 AND room=? AND deadline IS NOT NULL
          AND (SELECT COUNT(*) FROM seats WHERE room=? AND ready=1)=2`,match,match),
        ...rememberPair(db,match,now),sampleReady(db,match,now)
      );
    }
    if(action==='message') {
      requireThat(isId(input.id));
      const message=clean(input.text,500);
      await rate(db,'room/'+uid,40);
      commands.push(
        sql(`INSERT OR IGNORE INTO room_messages(room,ticket,sender,id,body,created)
          SELECT room,ticket,player,?,?,? FROM seats WHERE player=? AND ticket=? AND room=?`,
          input.id,message,now,uid,ticket,match),
        sql(`DELETE FROM room_messages WHERE rowid IN (
          SELECT rowid FROM room_messages WHERE room=(SELECT room FROM seats WHERE player=? AND ticket=? AND room=?)
          ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 50)`,uid,ticket,match)
      );
    }
    commands.push(
      sql('UPDATE seats SET heartbeat=? WHERE player=? AND ticket=? AND watch_until IS NULL AND heartbeat<=?',now,uid,ticket,now-6000),
      sql(`SELECT s.*, p.id AS peer,p.name,p.avatar,
          CASE WHEN s.room IS NULL AND s.listing IS NOT NULL THEN EXISTS(
            SELECT 1 FROM sessions WHERE token_hash=s.listed_by AND player=s.player AND expires>?
          ) ELSE 0 END AS listed,
          o.ready AS other_ready,o.mic AS other_mic,o.skill AS other_skill,o.region AS other_region,
          o.rules AS peer_rules,o.style AS other_style,o.language AS other_language,
          CASE WHEN s.ready=1 AND o.ready=1 THEN o.tag END AS other_tag,
          CASE WHEN s.ready=1 AND o.ready=1 AND s.keep_recent=1 AND o.keep_recent=1 THEN EXISTS(
            SELECT 1 FROM recent_teammates r WHERE r.player=s.player AND r.peer=o.player
              AND r.paired_at>=s.joined AND r.paired_at>?
          ) ELSE 0 END AS recorded
        FROM seats s LEFT JOIN seats o ON o.room=s.room AND o.player<>s.player
        LEFT JOIN players p ON o.player=p.id WHERE s.player=? AND s.ticket=?`,now,now-recentWindow,uid,ticket),
      sql(`SELECT id,sender AS senderId,body AS text,created FROM room_messages
        WHERE room=(SELECT room FROM seats WHERE player=? AND ticket=?)
        ORDER BY created,rowid LIMIT 50`,uid,ticket)
    );
    const results=await db.batch(commands);
    if(joined!==-1&&results[joined].meta.changes) {
      signal(c,'party',uid,...results.slice(joined+1,joined+3).flatMap(r=>r.results.map(row=>row.sender)));
    }
    if(pairing!==-1){
      const watch=results[pairing+2].results[0];
      if(watch){
        signal(c,'match',watch.player);
        signal(c,'party',watch.player);
        sendAlert(c,watch);
      }
    }
    if(action==='watch'||action==='wake'){
      requireThat(results[switchIndex].results.length,409);
      signal(c,'party',uid);
      signal(c,'match',uid);
    }
    const current=results.at(-2).results[0];
    if (!current) {
      requireThat(action==='status',409);
      return c.json({status:'idle'});
    }
    if(action==='listing'){
      requireThat(!current.room&&!!current.listed===input.listed,409);
      signal(c,'match',uid);
    }
    if(action==='ready'||action==='message') requireThat(current.room===match,409);
    const settings={ticketId:ticket,game:current.game,mode:current.mode,mic:!!current.mic,serverTime:now,
      ...(current.tier>0&&{rank:rankCode(current.game,current.tier),sameRank:!!current.same_rank}),
      ...(current.rules!=='{}'&&{rules:JSON.parse(current.rules)}),region:current.region,skill:current.skill,sameMic:!!current.same_mic,
      ...(current.style!=='any'&&{style:current.style}),...(current.language!=='any'&&{language:current.language})};
    if(!current.room) return c.json({...settings,status:'searching',startedAt:iso(current.joined),listed:!!current.listed,
      ...(current.extra_games!=='[]'&&{extraGames:JSON.parse(current.extra_games).map(row=>row.game)}),
      ...(current.watch_until&&{watchUntil:current.watch_until,watchFrom:current.watch_from,
        push:!!current.push_box,alertAt:current.alert_at,alertGame:current.alert_game})});
    requireThat(current.peer,409);
    const changed=pairing!==-1?results[pairing].results.length:results[updateIndex].meta.changes;
    if(changed)signal(c,'match',current.peer);
    if(action==='ready'&&results[updateIndex+2].meta.changes)signal(c,'friends',uid,current.peer);
    const opponent={id:current.peer,name:current.name,avatar:current.avatar,
      ...(current.peer_rules!=='{}'&&{rules:JSON.parse(current.peer_rules)}),mic:!!current.other_mic,ready:!!current.other_ready,skill:current.other_skill,region:current.other_region,
      ...(current.other_style!=='any'&&{style:current.other_style}),
      ...(current.other_language!=='any'&&{language:current.other_language})};
    if(current.ready && current.other_ready) opponent.gameTag=current.other_tag;
    return c.json({...settings,status:'found',privateRoom:!!current.invitation,matchId:current.room,opponent,
      ready:!!current.ready,remembered:!!current.recorded,
      readyUntil:current.deadline?iso(current.deadline):null,
      messages:results.at(-1).results.map(({created,...m})=>({...m,createdAt:iso(created)}))});
  };
  for (const action of ['join','leave','ready','message','listing','watch','wake','handoff']) app.post('/match/'+action, handle(action));
  app.get('/match/status',handle('status'));
}
