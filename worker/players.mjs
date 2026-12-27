import { body, clean, games, first, isId, iso, member, myProfile, ownMedia, preferences,
  rate, requireThat, rows, run, stmt } from './db.mjs';

const pair=(a,b)=>a<b?[a,b]:[b,a];
function owner(c) {
  const uid=member(c);
  requireThat(uid===c.req.param('user'),403);
  return uid;
}
const contacts=`WITH contacts AS (SELECT b AS peer FROM friends WHERE a=?
  UNION ALL SELECT a FROM friends WHERE b=?) `;
const dm=`SELECT id,sender AS senderId,recipient AS recipientId,content,created FROM messages `;
const format=({created,...row})=>({...row,createdAt:iso(created)});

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
    await run(db,'UPDATE players SET name=?,avatar=?,bio=?,preferences=? WHERE id=?',
      name,avatar,bio,JSON.stringify([...new Set(prefs)]),uid);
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
    const list=await rows(c.env.DB,contacts+`SELECT p.id,p.avatar,p.name,p.seen,
      (SELECT count(*) FROM posts WHERE author=p.id) AS posts
      FROM players p JOIN contacts ON p.id=peer ORDER BY p.seen DESC`,uid,uid);
    return c.json({friends:list.map(({seen,...player})=>({...player,level:1,
      status:seen>Date.now()-125000?'online':'offline',lastSeen:iso(seen)}))});
  });
  app.post('/friends/add',async c=>{
    const uid=member(c), db=c.env.DB, {friendId}=await body(c);
    requireThat(isId(friendId)&&uid!==friendId);
    await rate(db,'friend/'+uid,12);
    requireThat(await first(db,'SELECT 1 FROM players WHERE id=?',friendId),404);
    await run(db,'INSERT OR IGNORE INTO friends(a,b,created) VALUES (?,?,?)',...pair(uid,friendId),Date.now());
    return c.json({success:true});
  });
  app.delete('/friends/:peer',async c=>{
    await run(c.env.DB,'DELETE FROM friends WHERE a=? AND b=?',...pair(member(c),c.req.param('peer')));
    return c.json({success:true});
  });
  app.get('/messages/conversations',async c=>{
    const uid=member(c);
    const conversations=await rows(c.env.DB,contacts+`SELECT peer AS userId,
      (SELECT count(*) FROM messages WHERE recipient=? AND sender=peer AND seen=0) AS unreadCount
      FROM contacts`,uid,uid,uid);
    return c.json({conversations});
  });
  app.post('/messages/send',async c=>{
    const uid=member(c), db=c.env.DB, {id,recipientId:peer,content}=await body(c);
    requireThat(isId(id)&&isId(peer)&&peer!==uid);
    const result=await db.batch([
      stmt(db,`INSERT OR IGNORE INTO messages(id,sender,recipient,content,created)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM friends WHERE a=? AND b=?)`,
        id,uid,peer,clean(content,500),Date.now(),...pair(uid,peer)),
      stmt(db,dm+`WHERE id=? AND sender=? AND recipient=?
        AND EXISTS(SELECT 1 FROM friends WHERE a=? AND b=?)`,id,uid,peer,...pair(uid,peer))
    ]);
    const row=result[1].results[0];
    requireThat(row,403);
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
        allowed+' ORDER BY created DESC,rowid DESC LIMIT 100',uid,peer,peer,uid,...keys)
    ]);
    requireThat(result[0].results.length,403);
    return c.json({messages:result[2].results.reverse().map(format)});
  });
  app.get('/updates',async c=>{
    const uid=member(c);
    return c.json(await first(c.env.DB,contacts+`SELECT
      (SELECT count(*) FROM contacts) AS friends,
      (SELECT max(created) FROM messages WHERE recipient=? AND sender IN (SELECT peer FROM contacts)) AS latest,
      (SELECT count(*) FROM messages WHERE recipient=? AND seen=0 AND sender IN (SELECT peer FROM contacts)) AS unread,
      (SELECT max(created) FROM notices WHERE recipient=?) AS notice,
      (SELECT max(created) FROM posts) AS post`,uid,uid,uid,uid,uid));
  });
}
