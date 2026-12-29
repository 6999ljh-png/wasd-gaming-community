import {sampleMatched} from './duo-metrics.mjs';
import {seatRank} from './duo-ranks.mjs';
import {rulesFor,duoFit,withRules} from './game-rules.mjs';
import {compatible} from './feedback.mjs';
import { clearSquads } from './squad-state.mjs';
import { body, games, id, isId, member, rate, requireThat, rows, stmt } from './db.mjs';
import { signal } from './live.mjs';
import { clearStale, regions, validateSearch } from './seats.mjs';
import { visibleTo } from './social.mjs';

const limit=36;

// Use exactly the same active-session, visibility and moderation checks for
// reads and claims. A tab refreshed just before a block can hold a stale card.
const source=`FROM seats s JOIN sessions auth ON auth.token_hash=s.listed_by AND auth.player=s.player
  WHERE s.room IS NULL AND s.watch_until IS NULL AND s.listing IS NOT NULL AND s.listed_by IS NOT NULL
    AND s.heartbeat>? AND auth.expires>? AND s.player<>? AND ${visibleTo('s.player')}
    AND ${compatible('?','s.player')}
    AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=s.player AND expires>?)`;
const scope=(uid,now)=>[now-45000,now,uid,uid,uid,uid,uid,now,now];

export function countListings(db,uid,now){
  return stmt(db,'SELECT s.game,count(*) AS n '+source+' GROUP BY s.game',...scope(uid,now));
}

async function list(c){
  const uid=member(c),db=c.env.DB,now=Date.now();
  const {game,mode,region,mic}=c.req.query();
  const args=scope(uid,now);
  let query=`SELECT s.listing AS id,s.rules,s.game,s.mode,s.region,s.mic,s.same_mic AS sameMic,s.same_rank AS sameRank,s.skill ${source}`;
  if(game!==undefined){
    requireThat(games.includes(game));
    query+=' AND s.game=?';args.push(game);
  }
  if(mode!==undefined){
    requireThat(mode==='casual'||mode==='competitive');
    query+=' AND s.mode=?';args.push(mode);
  }
  if(region!==undefined){
    requireThat(regions.includes(region));
    if(region!=='any'){query+=" AND s.region IN ('any',?)";args.push(region);}
  }
  if(mic!==undefined){
    requireThat(mic==='on'||mic==='off');
    query+=' AND s.mic=?';args.push(+(mic==='on'));
  }
  // One bounded read. Never include an account, timestamps, tickets or a
  // contact handle. The random id cannot be used for seat or room operations.
  const result=await rows(db,query+' ORDER BY s.joined,s.listing LIMIT ?',...args,limit+1);
  return c.json({listings:result.slice(0,limit).map(({sameRank,...s})=>({...withRules(s),mic:!!s.mic,sameMic:!!s.sameMic,...(sameRank&&{sameRank:true})})),more:result.length>limit});
}

async function take(c) {
  const uid=member(c),db=c.env.DB,input=await body(c);
  const {listingId,game,mode,region='any',mic,sameMic=false,skill=0}=input;
  requireThat(isId(listingId));
  validateSearch(input);
  const {tier,sameRank}=await seatRank(db,uid,input);
  await rate(db,'board-take/'+uid,15);
  const now=Date.now(),room=id(),ticket=id();
  // Insert the guest only while this exact host is available. The guest has
  // just arrived, so the normal queue's mutual 12s/30s widening cannot apply.
  // Both writes are in one D1 transaction. A stale card cannot fall through
  // to random matching, consume an invitation or replace an existing search.
  const result=await db.batch([
    ...clearStale(db,now),...clearSquads(db,now),
    stmt(db,`INSERT OR IGNORE INTO seats(player,ticket,game,mode,mic,joined,heartbeat,region,same_mic,skill,rules,tier,same_rank)
      SELECT ?,?,s.game,s.mode,?,?,?,?,?,?,?,?,? ${source}
        AND s.listing=? AND s.game=? AND s.mode=? AND ${duoFit('s.rules','?')}
        AND (s.region=? OR s.region='any' OR ?='any')
        AND (s.mic=? OR (s.same_mic=0 AND ?=0))
        AND ((s.same_rank=0 AND ?=0) OR (s.tier>0 AND s.tier=?))
        AND (s.skill=0 OR ?=0 OR s.skill=?)
        AND NOT EXISTS(SELECT 1 FROM squad_members WHERE player=?)
        AND NOT EXISTS(SELECT 1 FROM duo_invites WHERE sender=? AND expires>?)
        AND NOT EXISTS(SELECT 1 FROM restrictions WHERE kind='ban' AND player=? AND expires>?)
        AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND player=? AND expires>?)`,
      uid,ticket,+mic,now,now,region,+sameMic,skill,rulesFor(game,input.rules),tier,+sameRank,...scope(uid,now),
      listingId,game,mode,rulesFor(game,input.rules),region,region,+mic,+sameMic,+sameRank,tier,skill,skill,uid,uid,now,uid,now,c.get('token'),uid,now),
    stmt(db,`UPDATE seats SET room=?,deadline=?,listing=NULL,listed_by=NULL,extra_games='[]'
      WHERE changes()=1 AND room IS NULL AND (listing=? OR (player=? AND ticket=?)) RETURNING player`,
      room,now+60000,listingId,uid,ticket),
    stmt(db,`DELETE FROM duo_invites WHERE recipient=? AND changes()=2 RETURNING sender`,uid),
    stmt(db,`DELETE FROM squad_invites WHERE recipient=? AND EXISTS (
      SELECT 1 FROM seats WHERE player=? AND room=?) RETURNING sender`,uid,uid,room),
    sampleMatched(db,room,now)
  ]);
  const seats=result.at(-4).results;
  requireThat(seats.length===2,409);
  signal(c,'match',...seats.map(s=>s.player));
  signal(c,'party',uid,...result.slice(-3,-1).flatMap(r=>r.results.map(i=>i.sender)));
  return c.json({ticketId:ticket});
}

export async function allowListing(c,listed) {
  requireThat(typeof listed==='boolean');
  if(!listed)return;
  requireThat(!c.get('muted'),423);
  await rate(c.env.DB,'board-post/'+member(c),10);
}

export function mountBoard(app) {
  app.get('/match/board',list);
  app.post('/match/board/join',take);
}
