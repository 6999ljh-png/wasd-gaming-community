import {createContext,useContext,useEffect,useMemo,useRef,type RefObject} from 'react';
import {useHub} from '../contexts/HubContext';

type Action='shown'|'open'|'like'|'save'|'comment'|'share'|'hide'|'less'|'match'|'news'|'readNews'|'quick';
type Source='recommended'|'following'|'all';
export type RecordAction=(action:Action,game?:string,revision?:number)=>void;
export const TimelineStats=createContext<RecordAction|undefined>(undefined);

export function useCommunityStats(active:boolean,source:Source){
  const {api,user,interests:{profile}}=useHub();
  const owner=active&&profile?.enabled&&profile.owner===user?.id?profile.owner:'';
  const revision=useRef(profile?.revision);
  revision.current=profile?.revision;
  // The owner is checked against the session by the API. The counter table
  // only receives hourly totals. No identifiers or text go in the events.
  const batch=useMemo(()=>{
    if(!owner)return;
    const queue:string[][]=[];
    let timer=0,closed=false;
    let guard=revision.current;
    function send(){
      window.clearTimeout(timer);timer=0;
      if(!queue.length)return;
      const events=queue.splice(0,32);
      void api('/forum/counts',{owner,revision:guard,events}).catch(()=>{});
    }
    const record:RecordAction=(action,game='',acceptedRevision)=>{
      if(closed||revision.current===undefined)return;
      guard=acceptedRevision??revision.current;
      queue.push([source==='all'?'latest':source,game,action]);
      if(queue.length>=32)send();
      else if(!timer)timer=window.setTimeout(send,2200);
    };
    return {record,watch(){
      closed=false;
      const pause=()=>{if(document.hidden)send();};
      document.addEventListener('visibilitychange',pause);
      return ()=>{closed=true;document.removeEventListener('visibilitychange',pause);send();};
    }};
  },[owner,api,source]);
  useEffect(()=>batch?.watch(),[batch]);
  return batch?.record;
}

// Count a card once per mount, after a full second of real visibility.
// A fast swipe, background tab or covered timeline isn't an impression.
export function useVisibleItem(ref:RefObject<HTMLElement>,kind:'news'|'shown',game?:string,inSheet=false){
  const record=useContext(TimelineStats);
  useEffect(()=>{
    const el=ref.current;
    if(!el||!record||!('IntersectionObserver' in window))return;
    let timer=0,seen=false;
    function visible(){
      if(document.hidden||!el||seen||!inSheet&&document.querySelector('[role=dialog]'))return false;
      const r=el.getBoundingClientRect();
      const top=Math.max(0,r.top),bottom=Math.min(r.bottom,innerHeight);
      return bottom-top>=Math.min(100,r.height*.6)&&el.contains(document.elementFromPoint((r.left+r.right)/2,(top+bottom)/2));
    }
    function check(){
      window.clearTimeout(timer);
      if(visible())timer=window.setTimeout(()=>{
        if(visible()){seen=true;record?.(kind,game);observer.disconnect();}
      },1000);
    }
    const observer=new IntersectionObserver(check,{threshold:[0,.15,.4,.6,.9]});
    observer.observe(el);
    document.addEventListener('visibilitychange',check);
    return ()=>{seen=true;observer.disconnect();window.clearTimeout(timer);document.removeEventListener('visibilitychange',check);};
  },[record,game,kind,ref,inSheet]);
  return record;
}
