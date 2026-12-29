import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {Friend} from '../contexts/CommunityContext';
import {communityApi,CommunityError} from '../utils/communityApi';

export type StoryStub={id:string;author:string;created:number;edited:number|null;game:string;seen:number;recent:number};
export type StoryIndex={owner:string;now:number;items:StoryStub[]};
export type StoryGroup={id:string;friend?:Friend;items:StoryStub[];unread:number;recent:boolean;start:StoryStub};
const windowMs=72*3600000;

export function useFriendStories(owner:string|undefined,token:string|undefined,friends:Friend[]){
  const [snapshot,update]=useState<{items:StoryStub[];offset:number}>({items:[],offset:0});
  const acknowledged=useRef(new Set<string>());
  const accept=useCallback((data?:StoryIndex)=>{
    if(!owner||data?.owner!==owner){update({items:[],offset:0});return;}
    // A friends refresh already in flight may predate our read receipt.
    const current=new Set(data.items.map(item=>item.id));
    for(const id of acknowledged.current)if(!current.has(id))acknowledged.current.delete(id);
    const items=data.items.map(i=>acknowledged.current.has(i.id)?{...i,seen:1}:i);
    update({items,offset:Date.now()-data.now});
  },[owner]);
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
      if(item.author!==owner&&!people.has(item.author))continue;
      const items=grouped.get(item.author)||[];
      items.push(item);
      grouped.set(item.author,items);
    }
    const groups:StoryGroup[]=[];
    let mine:StoryGroup|undefined;
    for(const [id,entries] of grouped){
      const items=entries.slice().reverse();
      const unread=items.filter(item=>!item.seen);
      const group={id,friend:people.get(id),items,unread:unread.length,recent:items.some(item=>item.recent),start:unread[0]||items[0]};
      if(id===owner)mine=group;
      else groups.push(group);
    }
    groups.sort((a,b)=>Number(!!b.unread)-Number(!!a.unread)||Number(b.recent)-Number(a.recent)||
      b.items.at(-1)!.created-a.items.at(-1)!.created);
    const fresh=groups.filter(g=>g.unread>0);
    return {accept,mark,groups,mine,fresh,unread:fresh.flatMap(g=>g.items.filter(i=>!i.seen).map(i=>i.id))};
  },[accept,mark,owner,snapshot,friends]);
}
