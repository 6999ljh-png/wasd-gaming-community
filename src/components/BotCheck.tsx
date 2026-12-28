import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { communityApi, CommunityError } from '../utils/communityApi';
import { useLanguage } from '../contexts/LanguageContext';
import { Spinner } from './Surface';

type Action='signup'|'login'|'post';
type Sdk={
  render:(el:HTMLElement,options:{
    sitekey:string; action:Action; theme:'auto'; size:'compact'|'flexible'; 'response-field':false;
    callback:(token:string)=>void; 'expired-callback':()=>void; 'error-callback':()=>boolean; 'timeout-callback':()=>void;
  })=>string;
  remove:(id:string)=>void;
};
let loading:Promise<Sdk>|undefined;
function load() {
  if(loading) return loading;
  loading=new Promise<Sdk>((resolve,reject)=>{
    const script=document.createElement('script');
    const fail=()=>{
      clearTimeout(timer);
      script.remove();
      loading=undefined;
      reject(Error('Turnstile unavailable'));
    };
    const timer=window.setTimeout(fail,12000);
    script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.defer=true;
    script.async=true;
    script.onload=()=>{
      const sdk=(window as Window&{turnstile?:Sdk}).turnstile;
      if(!sdk) return fail();
      clearTimeout(timer);
      resolve(sdk);
    };
    script.onerror=fail;
    document.head.appendChild(script);
  });
  return loading;
}

export function useBotCheck(action:Action|null) {
  const {l}=useLanguage();
  const host=useRef<HTMLDivElement>(null);
  const [requested,request]=useState<Action|null>(null);
  const [attempt,retry]=useState(0);
  const [answer,set]=useState<{key:string;state:'ready'|'widget'|'error';value?:string}>();
  const active=action&&(action==='signup'||requested===action)?action:null;
  const key=active+'-'+attempt;
  const result=answer?.key===key?answer:undefined;
  const again=()=>retry(i=>i+1);
  useEffect(()=>{
    set(undefined);
    const el=host.current;
    if(!active||!el)return;
    const purpose=active,element=el;
    let live=true,sdk:Sdk|undefined,id:string|undefined;
    const fail=()=>{if(live)set({key,state:'error'});};
    async function show() {
      const {sitekey}=await communityApi<{sitekey:string|null}>('','/auth/challenge');
      if(!live)return;
      if(!sitekey){set({key,state:'ready'});return;}
      sdk=await load();
      if(!live)return;
      set({key,state:'widget'});
      id=sdk.render(element,{sitekey,theme:'auto',action:purpose,'response-field':false,
        size:element.clientWidth>=300?'flexible':'compact',
        callback:value=>{if(live)set({key,state:'ready',value});},
        'error-callback':()=>{fail();return true;},
        'expired-callback':()=>{if(live)again();},
        'timeout-callback':fail
      });
    }
    void show().catch(fail);
    return ()=>{live=false;if(id&&sdk)sdk.remove(id);element.replaceChildren();};
  },[active,key]);
  function onFailure(err:unknown) {
    const needs=err instanceof CommunityError&&err.status===428;
    if(needs) request(action);
    if(needs||active)again();
    return needs;
  }
  const check=active&&<div className="bot-check" aria-live="polite">
    {!result&&<span><Spinner/>{l('安全检查中…','Checking…','安全檢查中…')}</span>}
    <div ref={host} hidden={result?.state==='error'}/>
    {result?.state==='error'&&<span role="alert">{l('验证未完成','Verification incomplete','驗證未完成')}
      <button type="button" className="text-link" onClick={again}><RefreshCw size={14}/>{l('重试','Retry','重試')}</button>
    </span>}
  </div>;
  return {check,pending:!!active&&result?.state!=='ready',turnstile:result?.value,onFailure};
}
