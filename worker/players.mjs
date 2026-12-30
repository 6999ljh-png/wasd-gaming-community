import {lifetime} from './story-access.mjs';
import {storyMessage} from './friend-stories.mjs';
import {validRank} from './duo-ranks.mjs';
import {withRules} from './game-rules.mjs';
import { squadUpdates } from './squad-state.mjs';
import { partyQueries, partySnapshot } from './party.mjs';
import { publishChecked } from './screen.mjs';
import { signal } from './live.mjs';
import { body, clean, games, first, isId, iso, member, myProfile, ownMedia, preferences,
  rate, requireThat, rows, run, stmt } from './db.mjs';

import { collectImages, publishImages, retireAvatar } from './images.mjs';
import { mountSocial, pair, socialInfo } from './social.mjs';
function owner(c) {
  const uid=member(c);
  requireThat(uid===c.req.param('user'),403);
  return uid;
}
const contacts=`WITH contacts AS (SELECT b AS peer FROM friends WHERE a=?
  UNION ALL SELECT a FROM friends WHERE b=?) `;
const dm=`SELECT id,sender AS senderId,recipient AS recipientId,content,created,story_post,
  (SELECT l.story FROM story_reply_links l JOIN private_stories s ON s.id=l.story
    JOIN story_grants g ON g.story=l.story AND g.viewer=messages.sender
    WHERE l.sender=messages.sender AND l.message=messages.id AND s.author=messages.recipient
      AND s.withdrawn=0 AND s.created>?) AS moment,
  (SELECT title FROM posts WHERE id=messages.story_post AND author=messages.recipient) AS story_title FROM messages `;
const format=({created,story_post,story_title,moment,...row})=>({...row,createdAt:iso(created),
  ...(moment&&{story:{id:moment,private:true}}),
  ...(story_post&&story_title&&{story:{id:story_post,title:story_title}})});

export function mountPlayers(app) {
  app.post('/users/status',async c=>{
    await run(c.env.DB,'UPDATE players SET seen=? WHERE id=?',Date.now(),member(c));
    return c.json({success:true});
  });
  app.put('/users/:user/profile',async c=>{
    const uid=owner(c), db=c.env.DB, data=await body(c);
    const name=clean(data.name,24), bio=clean(data.bio??'',240,true);
    const avatar=clean(data.avatar,160);
    if(!/^wasd:[0-8]$/.test(avatar)) await ownMedia(db,uid,[avatar]);
    const prefs=data.gamePreferences;
    requireThat(Array.isArray(prefs) && prefs.length<=5 && prefs.every(key=>preferences.includes(key)));
    await publishChecked(c,'player',[name,bio],[
      ...retireAvatar(db,uid,avatar),
      stmt(db,`UPDATE players SET name=?,avatar=CASE WHEN ? LIKE 'wasd:%' OR EXISTS(
        SELECT 1 FROM uploads WHERE player=? AND path=? AND private_story IS NULL) THEN ? END,bio=?,preferences=? WHERE id=?`,
        name,avatar,uid,avatar,avatar,bio,JSON.stringify([...new Set(prefs)]),uid),
      publishImages(db,[avatar])
    ]);
    await collectImages(c.env);
    return c.json({user:await myProfile(db,uid)});
  });
  app.post('/users/:user/game-preferences',async c=>{
    const uid=owner(c), db=c.env.DB,{gameId}=await body(c);
    requireThat(preferences.includes(gameId));
    const row=await first(db,`UPDATE players SET preferences=CASE WHEN json_array_length(preferences)<5
      AND NOT EXISTS(SELECT 1 FROM json_each(preferences) WHERE value=?)
      THEN json_insert(preferences,'$[#]',?) ELSE preferences END WHERE id=? RETURNING preferences`,
      gameId,gameId,uid);
    return c.json({gamePreferences:JSON.parse(row.preferences)});
  });
  // Personal competitive ranks never appear on the public player card.
  app.get('/users/:user/duo-ranks',async c=>{
    const saved=await rows(c.env.DB,'SELECT game,rank FROM duo_ranks WHERE player=?',owner(c));
    return c.json({ranks:Object.fromEntries(saved.map(({game,rank})=>[game,rank]))});
  });
  app.put('/users/:user/duo-ranks/:game',async c=>{
    const uid=owner(c),game=c.req.param('game'),{rank}=await body(c);
    requireThat(validRank(game,rank));
    await rate(c.env.DB,'duo-ranks/'+uid,60);
    if(rank)await run(c.env.DB,`INSERT INTO duo_ranks(player,game,rank) VALUES(?,?,?)
      ON CONFLICT(player,game) DO UPDATE SET rank=excluded.rank`,uid,game,rank);
    else await run(c.env.DB,'DELETE FROM duo_ranks WHERE player=? AND game=?',uid,game);
    return c.json({game,rank});
  });
  app.get('/users/:user/games',async c=>c.json({games:await rows(c.env.DB,
    'SELECT game AS gameId,title AS gameName,status,hours AS playTime FROM library WHERE player=? ORDER BY rowid DESC',owner(c))}));
  const saveGame=async c=>{
    const uid=owner(c), {gameId, gameName, status, playTime:hours=0}=await body(c);
    requireThat(games.includes(gameId) && (!c.req.param('game')||gameId===c.req.param('game')));
    requireThat(['playing','completed','wishlist','dropped'].includes(status) &&
      Number.isFinite(hours) && hours>=0 && hours<=999999);
    await run(c.env.DB,`INSERT INTO library(player,game,title,status,hours) VALUES(?,?,?,?,?)
      ON CONFLICT(player,game) DO UPDATE SET hours=excluded.hours,status=excluded.status`,
      uid,gameId,clean(gameName,80),status,hours);
    return c.json({success:true});
  };
  app.post('/users/:user/games',saveGame);
  app.put('/users/:user/games/:game',saveGame);
  app.delete('/users/:user/games/:game',async c=>{
    await run(c.env.DB,'DELETE FROM library WHERE player=? AND game=?',owner(c),c.req.param('game'));
    return c.json({success:true});
  });
  app.get('/friends',async c=>{
    const uid=member(c);
    const list=await rows(c.env.DB,contacts+`SELECT p.id,p.avatar,p.name,n.number AS wasdNumber,CASE WHEN p.show_presence=1 THEN p.seen END AS seen,
      (SELECT count(*) FROM posts WHERE author=p.id) AS posts
      FROM players p JOIN contacts ON p.id=peer LEFT JOIN wasd_numbers n ON n.player=p.id ORDER BY seen DESC,p.id`,uid,uid);
    const settings=await socialInfo(c.env.DB,uid,!!list.length);
    return c.json({...settings,friends:list.map(({seen,...player})=>({...player,level:1,
      status:seen>Date.now()-125000?'online':'offline',lastSeen:seen?iso(seen):undefined}))});
  });
  mountSocial(app);
  app.get('/messages/conversations',async c=>{
    const uid=member(c);
    const conversations=await rows(c.env.DB,contacts+`SELECT peer AS userId,
      (SELECT count(*) FROM messages WHERE recipient=? AND sender=peer AND seen=0) AS unreadCount
      FROM contacts`,uid,uid,uid);
    return c.json({conversations});
  });
  app.post('/messages/send',async c=>{
    const uid=member(c), db=c.env.DB, {id,recipientId:peer,content,story=null,owner}=await body(c);
    requireThat(isId(id)&&isId(peer)&&peer!==uid);
    if(story!==null)requireThat(owner===uid,403);
    await rate(db,'dm/'+uid,40);
    const text=clean(content,500);
    const result=await db.batch([
      ...(story!==null?storyMessage(db,uid,peer,id,text,story,Date.now()):[
      stmt(db,`INSERT OR IGNORE INTO messages(id,sender,recipient,content,created)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM friends WHERE a=? AND b=?)`,
        id,uid,peer,text,Date.now(),...pair(uid,peer))]),
      stmt(db,dm+`WHERE id=? AND sender=? AND recipient=?
        AND EXISTS(SELECT 1 FROM friends WHERE a=? AND b=?)`,Date.now()-lifetime,id,uid,peer,...pair(uid,peer))
    ]);
    const row=result.at(-1).results[0];
    requireThat(row,403);
    if(story!==null)requireThat((row.story_post||row.moment)===story&&row.content===text,409);
    if(result[0].meta.changes)signal(c,'message',uid,peer);
    return c.json({message:format(row)});
  });
  app.get('/messages/:peer',async c=>{
    const uid=member(c), peer=c.req.param('peer'), db=c.env.DB;
    requireThat(isId(peer)&&uid!==peer);
    const allowed='EXISTS(SELECT 1 FROM friends WHERE a=? AND b=?)';
    const keys=pair(uid,peer);
    const result=await db.batch([
      stmt(db,'SELECT 1 WHERE '+allowed,...keys),
      stmt(db,'UPDATE messages SET seen=1 WHERE recipient=? AND sender=? AND seen=0 AND '+allowed,uid,peer,...keys),
      stmt(db,dm+`WHERE ((recipient=? AND sender=?) OR (recipient=? AND sender=?)) AND `+
        allowed+' ORDER BY created DESC,rowid DESC LIMIT 100',Date.now()-lifetime,uid,peer,peer,uid,...keys)
    ]);
    requireThat(result[0].results.length,403);
    if(result[1].meta.changes)signal(c,'inbox',uid);
    return c.json({messages:result[2].results.reverse().map(format)});
  });
  app.get('/updates',async c=>{
    const uid=member(c),db=c.env.DB,now=Date.now();
    const [counts,seat,invites,squad,teamInvites]=await db.batch([
      stmt(db,contacts+`SELECT
      (SELECT count(*) FROM contacts) AS friends,
      (SELECT count(*) FROM friend_requests WHERE (recipient=? OR sender=?) AND declined=0 AND expires>?) AS requests,
      (SELECT max(created) FROM messages WHERE recipient=? AND sender IN (SELECT peer FROM contacts)) AS latest,
      (SELECT count(*) FROM messages WHERE recipient=? AND seen=0 AND sender IN (SELECT peer FROM contacts)) AS unread,
      (SELECT max(created) FROM notices WHERE recipient=?) AS notice,
      (SELECT count(*) FROM security_events WHERE player=? AND acknowledged=0 AND created>?) AS security,
      (SELECT max(created) FROM posts) AS post`,uid,uid,uid,uid,now,uid,uid,uid,uid,now-2592000000),
      ...partyQueries(db,uid,now),...squadUpdates(db,uid,now)
    ]);
    return c.json({...counts.results[0],squad:squad.results[0]||null,teamInvites:teamInvites.results.map(withRules),party:partySnapshot(seat,invites,now),
      slot:c.env.WASD_SLOT,mutedUntil:c.get('muted')||0});
  });
}
