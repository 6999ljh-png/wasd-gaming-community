import {useCallback,useEffect,useRef,useState} from 'react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {browserSubscription} from '../utils/matchPush';
import {inspectPush,pushPath,zone,type Devices,type StoryDevice,type BrowserPush,type Quiet} from '../utils/storyPush';
import {dismissStoryNotices} from './useStoryEntry';

type Status={browser:BrowserPush;devices:StoryDevice[]};
export function useStoryPush(owner:string){
  const {l,language,api,errorText}=useHub();
  const [view,setView]=useState<Status>();
  const [busy,wait]=useState(''),[error,warn]=useState(''),[message,say]=useState('');
  const [cooldown,count]=useState(0);
  const key=useRef(''),generation=useRef(0),saving=useRef(false);
  const load=useCallback(async()=>{
    if(saving.current)return;
    const request=++generation.current;
    try{
      const [remote,browser]=await Promise.all([api<Devices>(pushPath),inspectPush()]);
      if(request!==generation.current||remote.owner!==owner)return;
      const current=remote.devices.find(d=>d.current);
      if(browser.support==='ready'&&(!current||current.fingerprint!==browser.fingerprint)){
        // Preload the public key. Only the button below can request permission.
        try{
          if(!key.current)key.current=(await api<{publicKey:string}>('/match/push-key',{})).publicKey;
          browser.publicKey=key.current;
        }catch{browser.support='retry';}
      }
      if(request===generation.current)setView({browser,devices:remote.devices});
    }catch{if(request===generation.current)setView(undefined);}
    finally{if(request===generation.current)wait('');}
  },[api,owner]);

  useEffect(()=>{
    wait('load');void load();
    const resume=()=>{if(!document.hidden&&!saving.current){say('');warn('');void load();}};
    document.addEventListener('visibilitychange',resume);
    return ()=>{generation.current++;document.removeEventListener('visibilitychange',resume);};
  },[load]);
  useEffect(()=>{
    if(!cooldown)return;
    const timer=window.setTimeout(()=>count(prev=>Math.max(0,prev-1)),1000);
    return ()=>window.clearTimeout(timer);
  },[cooldown]);

  const device=view?.devices.find(d=>d.current);
  const connected=!!device&&!!view?.browser.fingerprint&&device.fingerprint===view.browser.fingerprint;
  async function change(action:'enable'|'save'|'test'|'remove',quiet:Quiet=null,target=device){
    if(!view||saving.current||busy)return;
    saving.current=true;
    const request=++generation.current;
    const schedule={owner,locale:language,zone:zone(),quiet};
    let result:Devices|undefined;
    wait(action);warn('');say('');
    try{
      if(action==='enable'){
        const publicKey=view.browser.publicKey;
        if(!publicKey)throw Error('No public key');
        // Called directly from the user click, also on iOS.
        const sub=await browserSubscription(publicKey);
        const {endpoint,keys}=sub.toJSON();
        if(!endpoint||!keys?.auth||!keys?.p256dh)throw Error('Incomplete subscription');
        result=await api<Devices>(pushPath,{...schedule,publicKey,subscription:{endpoint,keys}});
      }else if(action==='save'&&device){
        result=await api<Devices>(pushPath,{...schedule,id:device.id,revision:device.revision},'PUT');
      }else if(action==='remove'&&target){
        result=await api<Devices>(pushPath,{owner,id:target.id},'DELETE');
        if(target.current)void dismissStoryNotices(true);
      }else if(action==='test'&&device&&connected){
        await api(pushPath+'/test',{owner,id:device.id});
        if(request!==generation.current)return;
        count(60);
        say(l('推送服务已接收，请查看系统通知。','Accepted by the push service. Check your notifications.',
          '推播服務已接收，請查看系統通知。'));
        return;
      }
      if(request!==generation.current||!result||result.owner!==owner)return;
      const current=result.devices.find(d=>d.current);
      const browser=action==='enable'?{...view.browser,fingerprint:current?.fingerprint||undefined}:view.browser;
      setView({browser,devices:result.devices});
      if(action==='remove'&&target?.current){
        count(0);
        saving.current=false;
        void load();
      }
      say(action==='save'?l('推送设置已保存','Settings saved','推播設定已儲存'):
        action==='enable'?l('已开启，可以发送测试提醒了。','Enabled. Try a test notification.','已開啟，可以傳送測試提醒了。'):
        l('已关闭这台设备的好友动态推送。','Story push disabled for this device.','已關閉這台裝置的好友動態推播。'));
    }catch(e){
      if(request!==generation.current)return;
      const status=e instanceof CommunityError?e.status:0;
      if(status===409)key.current='';
      const incompatible=e instanceof Error&&e.message==='Key changed';
      if(status===429&&action==='test')count(60);
      warn(incompatible?l('本机保留了旧订阅。请在浏览器的网站设置中重置 WASD 的通知权限，刷新后再开启。',
        'This device has an old subscription. Reset notification permissions for WASD in site settings, reload and enable again.',
        '本機保留了舊訂閱。請在瀏覽器的網站設定中重設 WASD 的通知權限，重新整理後再開啟。'):
        status===410||status===404?l('这台设备的订阅已失效，请重新开启。','Subscription expired. Enable again.','這台裝置的訂閱已失效，請重新開啟。'):
        status===409?l('设置已变更，请核对后再试。','Review the updated settings and retry.','設定已變更，請核對後再試。'):
        status===429?l('操作过于频繁，请稍后再试。','Please wait before trying again.','操作過於頻繁，請稍後再試。'):
        action==='enable'&&window.Notification?.permission!=='granted'?
          l('未获通知权限，推送保持关闭。','Push is off. Permission was not granted.','未獲通知權限，推播保持關閉。'):
        action==='test'?l('测试未被接收，请检查连接后重试。','Test was not accepted. Check your connection and retry.','測試未被接收，請檢查連線後重試。'):errorText);
      saving.current=false;
      await load();
    }finally{
      if(request===generation.current){saving.current=false;wait('');}
    }
  }
  return {view,device,connected,busy,error,message,cooldown,change,
    reload:()=>{warn('');say('');wait('load');void load();}};
}
