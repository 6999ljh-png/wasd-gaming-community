import {useCallback,useEffect,useRef,useState} from 'react';
import {CommunityError} from '../utils/communityApi';
import {gameFor} from '../utils/games';

export type Picks=Record<string,1|-1>;
export type FeedProfile={
  owner:string;revision:number;enabled:boolean;choices:Picks;hidden:number;
  interests:{game:string;reason:string}[];
};
type Api=<T>(path:string,body?:object,method?:string)=>Promise<T>;
type Signal='hub'|'search'|'read';
type Change={enabled?:boolean;choices?:Picks;reset?:boolean}|{post:string;hide:boolean};
const path='/forum/interests';

export function useFeedInterests(owner:string|undefined,api:Api){
  const [profile,update]=useState<FeedProfile>(),[error,fail]=useState(false),[saving,wait]=useState(false);
  const active=owner&&profile?.owner===owner?profile:undefined;
  const sequence=useRef(0),writing=useRef(false);
  const sent=useRef(new Set<string>());
  const refresh=useCallback(async()=>{
    if(!owner||writing.current)return;
    const n=++sequence.current;
    try{
      const data=await api<FeedProfile>(path);
      if(data.owner!==owner)throw Error('Account changed');
      if(n===sequence.current){update(data);fail(false);}
    }catch{if(n===sequence.current)fail(true);}
  },[api,owner]);
  useEffect(()=>{
    update(undefined);fail(false);wait(false);
    sent.current.clear();writing.current=false;
    void refresh();
    function visible(){if(!document.hidden)void refresh();}
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',visible);
    return ()=>{
      ++sequence.current;
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',visible);
    };
  },[refresh]);
  const change=async(patch:Change,expected=active?.revision)=>{
    if(!active||writing.current||expected!==active.revision)return false;
    const n=++sequence.current;
    const shared={owner,revision:active.revision};
    writing.current=true;wait(true);
    let stale=false;
    try{
      if('post' in patch){
        const {total}=await api<{total:number}>('/forum/hidden',{...shared,...patch},'PUT');
        if(n!==sequence.current)return false;
        update({...active,hidden:total});
      }else{
        const data=await api<FeedProfile>(path,{...shared,enabled:active.enabled,choices:active.choices,...patch},'PUT');
        if(n!==sequence.current||data.owner!==owner)return false;
        if(!data.enabled||patch.reset)sent.current.clear();
        update(data);
      }
      fail(false);
      return true;
    }catch(e){
      stale=e instanceof CommunityError&&e.status===409;
      return false;
    }finally{
      if(n===sequence.current){
        writing.current=false;wait(false);
        if(stale)void refresh();
      }
    }
  };
  const revision=active?.revision,enabled=active?.enabled===true;
  const note=useCallback((name:string|undefined,kind:Signal)=>{
    if(!owner||!enabled||revision===undefined||document.hidden||writing.current)return;
    const game=gameFor(name)?.id;
    if(!game)return;
    const key=[owner,Math.floor(Date.now()/86400000),game,kind].join('/');
    if(sent.current.has(key))return;
    sent.current.add(key);
    void api('/forum/signals',{game,kind,owner,revision}).catch(()=>sent.current.delete(key));
  },[api,owner,revision,enabled]);
  return {profile:active,saving,error,change,note,refresh,enabled};
}
