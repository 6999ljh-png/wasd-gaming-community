import {useCallback,useEffect,useRef,useState} from 'react';
import {useHub} from '../contexts/HubContext';

export type Reservation={game:string;starts:number};
interface Activity {
  now:number;
  tomorrow:boolean;
  weekend:boolean;
  slots:number[];
  weekendSlots:number[];
  mine:Reservation|null;
  bookings:(Reservation&{n:number})[];
  waiting:{game:string;n:number}[];
}

export function useEvening(){
  const {api,user,page,modal,notify,l}=useHub();
  const [data,set]=useState<Activity>();
  const [busy,wait]=useState(false);
  const [failed,fail]=useState(false);
  const [changed,revise]=useState(0);
  const active=page==='home'||modal==='match'||modal==='notifications';
  const version=useRef(0);
  const saving=useRef(false);
  const lastReminder=useRef('');
  const load=useCallback(async()=>{
    if(document.hidden||saving.current)return;
    const seq=++version.current;
    try{
      const result=await api<Activity>('/match/activity');
      if(seq!==version.current)return;
      set(result);fail(false);
    }catch{if(seq===version.current)fail(true);}
  },[api]);
  const show=!!user||active;
  useEffect(()=>{
    if(!show)return;
    void load();
    const timer=window.setInterval(load,active&&user?30000:180000);
    document.addEventListener('visibilitychange',load);
    window.addEventListener('online',load);
    return ()=>{
      ++version.current;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',load);
      window.removeEventListener('online',load);
    };
  },[active,show,!!user,load,changed]);
  useEffect(()=>{
    if(!data)return;
    const seat=data.mine;
    if(seat&&seat.starts<=data.now&&seat.starts+3600000>data.now&&lastReminder.current!==seat.starts+seat.game){
      lastReminder.current=seat.starts+seat.game;
      notify(l('预约时段已开始，回首页参加匹配','Your session has started. Join from home.','預約時段已開始，回首頁參加配對'));
    }
    const next=Math.min(...data.slots.flatMap(time=>[time,time+3600000]).filter(t=>t>data.now));
    if(!Number.isFinite(next))return;
    const timer=window.setTimeout(load,next-data.now+250);
    return ()=>window.clearTimeout(timer);
  },[data,load,l,notify]);
  async function book(item:Reservation,cancel=false){
    if(saving.current)return false;
    saving.current=true;
    ++version.current;
    wait(true);
    try{
      set(await api<Activity>('/match/night',{...item,cancel}));
      fail(false);
      if(cancel)lastReminder.current='';
      return true;
    }catch{
      revise(n=>n+1);
      return false;
    }finally{saving.current=false;wait(false);}
  }
  return {data,busy,failed,load,book};
}
