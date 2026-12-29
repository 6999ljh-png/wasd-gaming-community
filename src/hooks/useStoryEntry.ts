import {useEffect,useRef,useState} from 'react';
import {useCommunity} from '../contexts/CommunityContext';
import {useHub} from '../contexts/HubContext';
import {useTeam} from '../contexts/DuoContext';

export async function dismissStoryNotices(includeTest=false){
  if(!('serviceWorker' in navigator))return;
  try{
    if(window.Notification?.permission==='granted')await navigator.clearAppBadge?.();
  }catch{ /* Badging is optional. */ }
  try{
    const registration=await navigator.serviceWorker.getRegistration('/');
    if(!registration?.getNotifications)return;
    const notices=await registration.getNotifications();
    for(const n of notices)if(n.tag==='wasd-stories'||includeTest&&n.tag==='wasd-story-test')n.close();
  }catch{ /* Some platforms can show notifications but cannot enumerate them. */ }
}

export function useStoryEntry(){
  const {user,page,id,modal,notify,l,go,open,consumeEntry,errorText}=useHub();
  const {stories,refresh,loading,loadFailed,chatWith}=useCommunity();
  const chatId=chatWith?.id;
  const {needsReady}=useTeam();
  const [tap,queue]=useState<'stories'|'settings'>();
  const requested=useRef<number>();
  const unread=page==='forum'&&id==='unread';
  useEffect(()=>{
    const receive=(event:MessageEvent)=>{
      if(event.data?.type==='wasd-open-stories')queue('stories');
      else if(event.data?.type==='wasd-story-settings')queue('settings');
      else return;
      event.ports?.[0]?.postMessage('received');
    };
    navigator.serviceWorker?.addEventListener('message',receive);
    return ()=>navigator.serviceWorker?.removeEventListener('message',receive);
  },[]);
  // Never discard a post draft, interrupt a chat or cover a ready check.
  useEffect(()=>{
    if(!tap||modal||chatId||needsReady)return;
    function resume(){
      // The quick composer lives inline. Some nested dialogs are independent
      // of the app modal, so also wait for their own controls to close.
      if(document.querySelector('[data-defer-notifications],[role="dialog"][data-state="open"]'))return;
      observer.disconnect();
      queue(undefined);
      if(tap==='settings')go('privacy','stories');
      else if(!unread)go('forum','unread');
    }
    const observer=new MutationObserver(resume);
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-state']});
    resume();
    return ()=>observer.disconnect();
  },[tap,modal,chatId,needsReady,unread]);
  useEffect(()=>{
    if(!unread){requested.current=undefined;return;}
    if(!user||modal||needsReady||chatId||loading)return;
    if(!loadFailed&&requested.current===undefined){
      requested.current=stories.received;
      void refresh();
      return;
    }
    if(!loadFailed&&requested.current===stories.received)return;
    consumeEntry();
    if(loadFailed)notify(errorText);
    else if(stories.fresh.length)open('stories','unread');
    else notify(l('暂无新的好友动态','You’re all caught up','暫無新的好友動態'));
  },[unread,user,modal,chatId,needsReady,loading,loadFailed,stories.received,refresh]);
  useEffect(()=>{
    if(!user)void dismissStoryNotices(true);
    else if(!loading&&!loadFailed&&stories.received&&!stories.unread.length)void dismissStoryNotices();
  },[user?.id,loading,loadFailed,!!stories.received,stories.unread.length]);
}
