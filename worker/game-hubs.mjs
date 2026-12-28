import {countListings} from './board.mjs';
import {countSquads} from './squads.mjs';
import {body,clean,member,rate,requireThat,rows,stmt} from './db.mjs';
import {gameId} from './game-key.mjs';
import {checkNickname} from './screen.mjs';
import {visibleTo} from './social.mjs';

export function mountGameHubs(app) {
  app.get('/games/active',async c=>{
    const uid=member(c),db=c.env.DB,now=Date.now();
    const [duos,squads]=await db.batch([countListings(db,uid,now),countSquads(db,uid,now)]);
    return c.json({duos:duos.results,squads:squads.results});
  });
  // Votes only store the game name and voter. There is no separate owner:
  // revoking the last vote, or removing that account, removes the entry.
  app.get('/games/wishes',async c=>{
    const uid=member(c);
    const wishes=await rows(c.env.DB,`SELECT min(w.title) AS title,count(*) AS votes,max(w.player=?) AS mine
      FROM game_wishes w WHERE ${visibleTo('w.player')} AND NOT EXISTS
      (SELECT 1 FROM restrictions r WHERE r.player=w.player AND r.expires>?)
      GROUP BY w.game_key ORDER BY mine DESC,votes DESC,max(w.created) DESC LIMIT 60`,uid,uid,uid,Date.now());
    return c.json({wishes});
  });
  app.post('/games/wishes',async c=>{
    const uid=member(c),db=c.env.DB,input=await body(c);
    const title=clean(input.title,48).normalize('NFKC').replace(/\s+/g,' ');
    requireThat(typeof input.support==='boolean'&&title.length<=48&&
      /^[\p{L}\p{N}][\p{L}\p{N} :&'!·’+()\-]*$/u.test(title)&&!(/\d{7}/.test(title)));
    const key=title.toLowerCase().replaceAll(' ','');
    await rate(db,'wishes/'+uid,12);
    if(input.support){
      requireThat(!c.get('muted'),423);
      requireThat(!gameId(title),409);
      checkNickname(title);
      await rate(db,'wish-daily/'+uid,15,86400000);
      const vote=await stmt(db,`INSERT OR IGNORE INTO game_wishes(player,game_key,title,created)
        SELECT ?,?,?,? WHERE (SELECT count(*) FROM game_wishes WHERE player=?)<10 RETURNING player`,
        uid,key,title,Date.now(),uid).first();
      requireThat(vote,409);
    }else await stmt(db,'DELETE FROM game_wishes WHERE game_key=? AND player=?',key,uid).run();
    return c.json({success:true});
  });
}
