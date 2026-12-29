import {body,isId,member,requireThat,stmt} from './db.mjs';
import {signal} from './live.mjs';

// Only the preferences set by this account are returned to the client.
export function optionQueries(db,uid){
  return [stmt(db,'SELECT alerts,revision FROM story_options WHERE player=?',uid),
    stmt(db,'SELECT peer,mode,limited FROM story_contacts WHERE player=? AND (mode<>? OR limited=1)',uid,'normal')];
}
export function formatOptions(config,list){
  return {...(config.results[0]||{alerts:'all',revision:0}),
    contacts:list.results.map(x=>({...x,limited:!!x.limited}))};
}

export function mountStoryOptions(app){
  app.put('/forum/stories/options',async c=>{
    const uid=member(c),db=c.env.DB;
    const {owner,revision,peer,mode,limited,alerts}=await body(c);
    requireThat(owner===uid,403);
    requireThat(Number.isSafeInteger(revision)&&revision>=0);
    const individual=peer!==undefined;
    if(individual){
      requireThat(isId(peer)&&peer!==uid&&alerts===undefined);
      requireThat(['normal','star','quiet','hidden'].includes(mode)&&typeof limited==='boolean');
    }else requireThat(['all','stars','off'].includes(alerts)&&mode===undefined&&limited===undefined);
    const commands=[stmt(db,'INSERT OR IGNORE INTO story_options(player) VALUES(?)',uid)];
    if(individual){
      // The revision bump and exactly one contact update are atomic. A stale
      // device cannot undo a newer restriction or write after unfriend.
      commands.push(
        stmt(db,`UPDATE story_options SET revision=revision+1 WHERE player=? AND revision=?
          AND EXISTS(SELECT 1 FROM friends WHERE a=min(?,?) AND b=max(?,?))
          RETURNING revision,coalesce((SELECT limited FROM story_contacts WHERE player=? AND peer=?),0) AS previous`,
          uid,revision,uid,peer,uid,peer,uid,peer),
        stmt(db,`INSERT INTO story_contacts(player,peer,mode,limited) SELECT ?,?,?,? WHERE changes()=1
          ON CONFLICT(player,peer) DO UPDATE SET mode=excluded.mode,limited=excluded.limited`,uid,peer,mode,+limited)
      );
      // Removing the restriction later must not reinstate old private grants.
      if(limited)commands.push(stmt(db,`DELETE FROM story_grants WHERE changes()=1 AND viewer=? AND story IN
        (SELECT id FROM private_stories WHERE author=?)`,peer,uid));
    }else commands.push(stmt(db,`UPDATE story_options SET alerts=?,revision=revision+1
      WHERE player=? AND revision=? RETURNING revision`,alerts,uid,revision));
    const results=await db.batch([...commands,...optionQueries(db,uid)]);
    requireThat(results[1].results.length,409);
    // Only changing the peer's access calls for a refresh on their device.
    const sharingChanged=individual&&!!results[1].results[0].previous!==limited;
    signal(c,'stories',uid,...(sharingChanged?[peer]:[]));
    return c.json({options:formatOptions(results.at(-2),results.at(-1))});
  });
}
