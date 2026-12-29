import {useCallback,useEffect,useRef,useState} from 'react';
import {useHub} from '../contexts/HubContext';
import {rankedGame,rankScale} from '../utils/duoRank';
import type {Options} from './useDuo';

type RankMap=Record<string,string>;

// Mounted inside the per-account provider. A guest draft survives a login
// without ever changing the account's saved ranks just by signing in.
export function useDuoRanks(uid:string,guest?:Options){
  const {api}=useHub();
  const path='/users/'+uid+'/duo-ranks';
  const [saved,setSaved]=useState<RankMap>({});
  const [temporary,setTemporary]=useState<RankMap>(()=>guest?.rank?{[guest.game]:guest.rank}:{});
  const [loaded,setLoaded]=useState(!uid);
  const [failed,setFailed]=useState(false);
  const [writing,setWriting]=useState('');
  const [saveError,setSaveError]=useState('');
  const version=useRef(0);
  const lock=useRef(false);
  const load=useCallback(async()=>{
    if(!uid||lock.current)return;
    const seq=++version.current;
    try{
      const {ranks}=await api<{ranks:RankMap}>(path);
      if(seq!==version.current)return;
      setSaved(ranks);setFailed(false);setLoaded(true);
    }catch{
      if(seq===version.current){setFailed(true);setLoaded(true);}
    }
  },[uid,path,api]);
  useEffect(()=>{
    if(!uid)return;
    void load();
    const refresh=()=>{if(!document.hidden)void load();};
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      version.current++;
      window.removeEventListener('online',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[uid,load]);
  function value(game:string,fallback=''){
    const rank=temporary[game]??saved[game]??fallback;
    return rankScale(game).includes(rank)?rank:'';
  }
  // A slow profile read must not add a step to a normal search. Leaving rank
  // undefined lets the Worker use the account's saved value on this request.
  // An explicit same-rank requirement still needs a known rank in the UI.
  function forSearch({game,mode,sameRank,legacyRank,extraGames}:Options){
    const ranked=rankedGame(game,mode);
    const current=ranked?value(game,legacyRank):'';
    const missing=ranked&&sameRank?(extraGames||[]).filter(g=>!rankScale(g).includes(saved[g])):[];
    return {ranked,missing,rank:current||(!loaded||failed?undefined:''),
      blocked:missing.length>0||ranked&&(writing===game||!!sameRank&&!current)};
  }
  async function save(game:string,rank:string) {
    if(lock.current||!rankScale(game).length||(rank&&!rankScale(game).includes(rank)))return false;
    if(!uid){
      setTemporary(old=>({...old,[game]:rank}));
      return true;
    }
    lock.current=true;
    const seq=++version.current;
    setWriting(game);setSaveError('');
    try{
      await api(path+'/'+game,{rank},'PUT');
      if(seq!==version.current)return false;
      setSaved(old=>({...old,[game]:rank}));
      setTemporary(old=>{const next={...old};delete next[game];return next;});
      return true;
    }catch{
      if(seq===version.current)setSaveError(game);
      return false;
    }finally{
      lock.current=false;
      if(seq===version.current){
        setWriting('');
        if(failed)void load();
      }
    }
  }
  return {saved,temporary,loaded,failed,writing,saveError,value,forSearch,save,load};
}
