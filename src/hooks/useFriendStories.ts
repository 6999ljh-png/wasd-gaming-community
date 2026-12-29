import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {Friend} from '../contexts/CommunityContext';
import {communityApi,CommunityError} from '../utils/communityApi';

export type StoryStub={id:string;author:string;created:number;edited:number|null;game:string;seen:number;recent:number};
export type StoryMode='normal'|'star'|'quiet'|'hidden';
export type ContactOption={peer:string;mode:StoryMode;limited:boolean};
export type StoryOptions={alerts:'all'|'stars'|'off';revision:number;contacts:ContactOption[]};
export type Visibility='public'|'friends'|'selected'|'self';
export type Audience={scope:Visibility;viewers:string[]};
export type StoryIndex={owner:string;now:number;items:StoryStub[];options?:StoryOptions};
const defaults:StoryOptions={alerts:'all',revision:0,contacts:[]};
export type StoryGroup={id:string;friend?:Friend;items:StoryStub[];unread:number;mode:StoryMode;recent:boolean;start:StoryStub};
const windowMs=72*3600000;

export function useFriendStories(owner:string|undefined,token:string|undefined,friends:Friend[]){
  const [snapshot,update]=useState<{items:StoryStub[];offset:number}>({items:[],offset:0});
  const [received,sync]=useState(0);
  const acknowledged=useRef(new Set<string>());
  const [options,apply]=useState<StoryOptions>(defaults);
  const setOptions=useCallback((next:StoryOptions)=>apply(old=>old.revision>next.revision?old:next),[]);
  const preferences=useMemo(()=>new Map(options.contacts.map(row=>[row.peer,row])),[options]);
  const accept=useCallback((data?:StoryIndex)=>{
    if(!owner||data?.owner!==owner){update({items:[],offset:0});apply(defaults);return;}
    sync(n=>n+1);
    setOptions(data.options||defaults);
    // A friends refresh already in flight may predate our read receipt.
    const current=new Set(data.items.map(item=>item.id));
    for(const id of acknowledged.current)if(!current.has(id))acknowledged.current.delete(id);
    const items=data.items.map(i=>acknowledged.current.has(i.id)?{...i,seen:1}:i);
    update({items,offset:Date.now()-data.now});
  },[owner,setOptions]);
  useEffect(()=>{
    if(!snapshot.items.length)return;
    const expires=Math.min(...snapshot.items.map(i=>i.created))+windowMs+snapshot.offset;
    const t=window.setTimeout(()=>update(prev=>({...prev,items:prev.items.filter(i=>
      i.created+windowMs+prev.offset>Date.now())})),Math.max(1,expires-Date.now()));
    return ()=>window.clearTimeout(t);
  },[snapshot]);
  const mark=useCallback(async(ids:string[])=>{
    if(!owner||!token||!ids.length)return;
    const send=()=>communityApi(token,'/forum/stories/read',{owner,ids},'PUT');
    try{await send();}
    catch(error){
      // Only retry a lost connection or a transient server response. Resend
      // the same IDs and account, never recompute "all" from a newer tray.
      if(error instanceof CommunityError&&error.status<500)throw error;
      await new Promise(resolve=>window.setTimeout(resolve,900));
      await send();
    }
    const done=new Set(ids);
    ids.forEach(id=>acknowledged.current.add(id));
    update(prev=>({...prev,items:prev.items.map(item=>done.has(item.id)?{...item,seen:1}:item)}));
  },[owner,token]);
  return useMemo(()=>{
    const people=new Map(friends.map(friend=>[friend.id,friend]));
    const grouped=new Map<string,StoryStub[]>();
    for(const item of snapshot.items){
      if(item.author!==owner&&(!people.has(item.author)||preferences.get(item.author)?.mode==='hidden'))continue;
      const items=grouped.get(item.author)||[];
      items.push(item);
      grouped.set(item.author,items);
    }
    const groups:StoryGroup[]=[];
    let mine:StoryGroup|undefined;
    for(const [id,entries] of grouped){
      const items=entries.slice().reverse();
      const unread=items.filter(item=>!item.seen);
      const mode=preferences.get(id)?.mode||'normal';
      const group:StoryGroup={id,friend:people.get(id),items,mode,unread:unread.length,
        recent:items.some(item=>item.recent),start:unread[0]||items[0]};
      if(id===owner)mine=group;
      else groups.push(group);
    }
    const priority={star:2,normal:1,quiet:0,hidden:0};
    groups.sort((a,b)=>Number(!!b.unread)-Number(!!a.unread)||priority[b.mode]-priority[a.mode]||Number(b.recent)-Number(a.recent)||
      b.items.at(-1)!.created-a.items.at(-1)!.created);
    // Quiet stories keep their rings, but make no notification entry.
    const fresh=groups.filter(g=>g.unread>0&&g.mode!=='quiet'&&
      (options.alerts==='all'||options.alerts==='stars'&&g.mode==='star'));
    return {accept,mark,received,groups,mine,fresh,options,setOptions,preferences,
      unread:fresh.flatMap(g=>g.items.filter(i=>!i.seen).map(i=>i.id))};
  },[accept,mark,received,owner,snapshot,friends,options,setOptions,preferences]);
}
