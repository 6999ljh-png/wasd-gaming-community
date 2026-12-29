import {first,isId,stmt} from './db.mjs';

export const lifetime=72*3600000;
export const privateKey=value=>typeof value==='string'&&value.startsWith('moment:')&&isId(value.slice(7));
export const postKey=value=>typeof value==='string'&&value.startsWith('post:')&&isId(value.slice(5));

// Use the same visibility checks for the tray, private content, images,
// video ranges, read receipts, hearts and replies. A known path is no grant.
const relationships=`, peers(peer,since) AS (
    SELECT b,created FROM friends JOIN viewer ON a=uid
    UNION ALL SELECT a,created FROM friends JOIN viewer ON b=uid
    UNION ALL SELECT uid,0 FROM viewer
  ), contacts AS (
    SELECT uid,at,peer,since FROM viewer CROSS JOIN peers f WHERE
      NOT EXISTS(SELECT 1 FROM blocks WHERE player=uid AND blocks.peer=f.peer)
      AND NOT EXISTS(SELECT 1 FROM blocks WHERE player=f.peer AND blocks.peer=uid)
      AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=f.peer AND kind='ban' AND expires>at)
      AND NOT EXISTS(SELECT 1 FROM story_contacts x WHERE x.player=uid AND x.peer=f.peer AND x.mode='hidden')
      AND NOT EXISTS(SELECT 1 FROM story_contacts x WHERE x.player=f.peer AND x.peer=uid AND x.limited=1)
  )`;
const validTime=`t.author=f.peer AND t.created>f.at-${lifetime} AND t.created<=f.at AND t.created>=f.since`;
const privateSet=`, limited AS (
    SELECT t.id,t.author,t.created,NULL AS edited,t.game,f.uid,coalesce(g.seen,0) AS opened
    FROM contacts f CROSS JOIN private_stories t
    LEFT JOIN story_grants g ON g.story=t.id AND g.viewer=f.uid
    WHERE ${validTime} AND t.withdrawn=0 AND (t.author=f.uid OR g.viewer IS NOT NULL)
  ) `;
export const limited=`WITH viewer(uid,at) AS (VALUES(?,?))`+relationships+privateSet;
export const eligible=limited+`, available AS (
    SELECT t.id,t.author,t.created,t.edited,t.game,f.uid,0 AS opened
    FROM contacts f CROSS JOIN posts t
    WHERE ${validTime} AND NOT EXISTS(SELECT 1 FROM feed_hidden WHERE player=f.uid AND post=t.id)
    UNION ALL SELECT * FROM limited
  ) `;

// The media route lives outside the app's normal API session middleware.
export async function canReadPrivateMedia(db,path,session,now){
  if(!session)return false;
  return !!await first(db,`WITH viewer(uid,at) AS (
    SELECT s.player,? FROM sessions s WHERE s.token_hash=? AND s.expires>?
      AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=s.player AND kind='ban' AND expires>?)
  )`+relationships+privateSet+`SELECT 1 FROM uploads u JOIN limited l ON l.id=u.private_story AND l.author=u.player
    WHERE u.path=?`,now,session,now,now,path);
}

export function forgetStoryPair(db,uid,peer){
  return [
    stmt(db,`DELETE FROM story_reads WHERE
      (viewer=? AND post IN (SELECT id FROM posts WHERE author=?)) OR
      (viewer=? AND post IN (SELECT id FROM posts WHERE author=?))`,uid,peer,peer,uid),
    stmt(db,`DELETE FROM story_grants WHERE
      (viewer=? AND story IN (SELECT id FROM private_stories WHERE author=?)) OR
      (viewer=? AND story IN (SELECT id FROM private_stories WHERE author=?))`,uid,peer,peer,uid),
    stmt(db,'DELETE FROM story_contacts WHERE (player=? AND peer=?) OR (player=? AND peer=?)',uid,peer,peer,uid),
    stmt(db,'UPDATE story_options SET revision=revision+1 WHERE player IN (?,?)',uid,peer)
  ];
}
