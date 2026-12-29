import ranks from '../src/utils/ranks.json' with {type:'json'};
import {first,requireThat} from './db.mjs';

const scale=game=>Object.hasOwn(ranks.games,game)?ranks.games[game]:[];
export const rankCode=(game,tier)=>scale(game)[tier-1];
export const validRank=(game,code)=>scale(game).length>0&&(code===''||scale(game).includes(code));

// Omission uses the account default. An explicit empty string opts out for
// this search. Neither case changes the profile or discloses it to the peer.
export async function seatRank(db,uid,input){
  const {game,mode,sameRank=false}=input;
  requireThat(typeof sameRank==='boolean');
  if(mode!=='competitive'||!scale(game).length){
    requireThat(!sameRank&&(input.rank===undefined||input.rank===''));
    return {tier:0,sameRank:false};
  }
  let code=input.rank;
  if(code===undefined){
    // Pre-upgrade clients may still send a fixed game-specific rank.
    code=input.rules?.rank??(await first(db,'SELECT rank FROM duo_ranks WHERE player=? AND game=?',uid,game))?.rank??'';
  }
  requireThat(validRank(game,code)&&(!sameRank||code!==''));
  return {tier:scale(game).indexOf(code)+1,sameRank};
}

// Unknown ranks don't bar newcomers. A same-rank request always requires
// two declared, equal ranks, including when joining a listed seat directly.
export const rankFit=`CASE WHEN s.same_rank=1 OR me.same_rank=1
  THEN s.tier=me.tier AND s.tier>0
  ELSE s.tier=0 OR me.tier=0 OR abs(s.tier-me.tier)<=1
    OR (abs(s.tier-me.tier)<=2 AND max(s.joined,me.joined)<=?)
    OR max(s.joined,me.joined)<=? END`;
export const rankDistance=`CASE WHEN me.tier=0 THEN 0 WHEN s.tier=0 THEN 100 ELSE abs(s.tier-me.tier) END`;
