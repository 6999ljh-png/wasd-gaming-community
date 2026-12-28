import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { communityApi } from '../utils/communityApi';
import { finishGoogle } from '../utils/signIn';
import { Spinner } from './Surface';

type Purpose='login'|'link'|'reset';
type Options={enabled:false}|{enabled:true;clientId:string;nonce:string;state:string};
type GoogleId={
  initialize:(opts:{client_id:string;nonce:string;auto_select:false;ux_mode:'popup';
    callback:(response:{credential:string})=>void})=>void;
  renderButton:(element:HTMLElement,options:{type:'standard';theme:'outline';size:'large';width:number;
    shape:'rectangular';text:'continue_with';locale:string})=>void;
};
type Props={
  purpose:Purpose; remember?:boolean; fallback?:ReactNode;
  busy:boolean; setBusy:(busy:boolean)=>void;
};

let loading:Promise<GoogleId>|undefined;
function loadSdk() {
  if(!loading) loading=new Promise<GoogleId>((resolve,reject)=>{
    const script=document.createElement('script');
    const fail=()=>{
      clearTimeout(timer);
      script.remove();
      loading=undefined;
      reject(Error('Google Identity Services unavailable'));
    };
    const timer=window.setTimeout(fail,10000);
    script.async=true;
    script.src='https://accounts.google.com/gsi/client';
    script.onload=()=>{
      const api=(window as Window & {google?:{accounts?:{id?:GoogleId}}}).google?.accounts?.id;
      if(!api) return fail();
      clearTimeout(timer);
      resolve(api);
    };
    script.onerror=fail;
    document.head.appendChild(script);
  });
  return loading;
}

export function GoogleSignIn({purpose,remember=true,fallback,busy,setBusy}:Props) {
  const {l,language}=useLanguage();
  const [status,setStatus]=useState<'loading'|'ready'|'off'|'error'|'checking'>('loading');
  const [attempt,retry]=useState(0);
  const mount=useRef<HTMLDivElement>(null);
  const current=useRef({remember,busy,setBusy});
  current.current={remember,busy,setBusy};
  useEffect(()=>{
    const element=mount.current;
    if(!element) return;
    let live=true,submitted=false;
    setStatus('loading');
    async function prepare(node:HTMLElement) {
      const data=await communityApi<Options>('','/auth/google/options',{purpose});
      if(!live) return;
      if(!data.enabled) {setStatus('off');return;}
      // No requests to Google until a registered web client is enabled.
      const id=await loadSdk();
      if(!live) return;
      id.initialize({client_id:data.clientId,nonce:data.nonce,auto_select:false,ux_mode:'popup',
        callback:async({credential})=>{
          if(!live||submitted||current.current.busy) return;
          submitted=true;
          current.current.setBusy(true);
          setStatus('checking');
          try {
            const {result}=await communityApi<{result:string}>('','/auth/google/verify',{
              credential,state:data.state,remember:current.current.remember
            });
            if(live) finishGoogle(result,purpose);
          } catch {
            if(live) {current.current.setBusy(false);setStatus('error');}
          }
        }});
      node.replaceChildren();
      id.renderButton(node,{type:'standard',theme:'outline',size:'large',shape:'rectangular',
        width:Math.min(400,Math.max(200,Math.floor(node.clientWidth))),text:'continue_with',locale:language});
      setStatus('ready');
    }
    void prepare(element).catch(()=>{if(live)setStatus('error');});
    return ()=>{live=false;element.replaceChildren();};
  },[purpose,attempt,language]);
  return <div className="google-signin">
    <div ref={mount} className="google-mount" aria-hidden={status!=='ready'} data-ready={status==='ready'&&!busy}/>
    {(status==='checking'||status==='loading')&&<div className="google-wait"><Spinner/></div>}
    {status==='error'&&<div className="google-error" role="alert">
      <span>{l('Google 验证未完成。','Google verification failed.','Google 驗證未完成。')}</span>
      <button className="text-link" type="button" disabled={busy} onClick={()=>retry(n=>n+1)}>
        <RefreshCw size={14}/>{l('重试','Retry','重試')}</button>
    </div>}
    {(status==='off'||status==='error')&&fallback}
    {status==='off'&&!fallback&&<small>{l('Google 登录暂不可用。','Google sign-in is unavailable.','Google 登入暫不可用。')}</small>}
  </div>;
}
