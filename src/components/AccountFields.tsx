import { useEffect, useId, useState, type RefObject } from 'react';
import { Eye, EyeOff, Gamepad2, Mail, ShieldCheck, UserRoundCheck } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { communityApi } from '../utils/communityApi';
import type { Pending, Provider } from '../utils/signIn';

export function PasswordField({label,value,onChange,fresh=false,errorId,inputRef}:{
  label:string;value:string;onChange:(value:string)=>void;fresh?:boolean;
  errorId?:string;inputRef?:RefObject<HTMLInputElement>;
}) {
  const [visible,setVisible]=useState(false);
  const {l}=useLanguage();
  const id=useId();
  return <div className="password-field">
    <label htmlFor={id}>{label}</label>
    <div><input ref={inputRef} className="field" id={id} required minLength={8} maxLength={128} type={visible?'text':'password'}
      aria-invalid={errorId?true:undefined} aria-describedby={errorId}
      autoComplete={fresh?'new-password':'current-password'} value={value} onChange={e=>onChange(e.target.value)}
      placeholder={fresh?l('至少 8 个字符','At least 8 characters','至少 8 個字元'):l('输入密码','Enter password','輸入密碼')}/>
      <button type="button" className="tool" aria-controls={id} aria-label={visible?l('隐藏密码','Hide password','隱藏密碼'):l('显示密码','Show password','顯示密碼')}
        onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button>
    </div>
  </div>;
}

export function ProviderIcon({provider}:{provider:Provider}) {
  if(provider==='google') return <UserRoundCheck size={19}/>;
  return provider==='steam'?<Gamepad2 size={20}/>:<Mail size={19}/>;
}
export function Verified({proof}:{proof:Pending}) {
  const {l}=useLanguage();
  return <div className="verified-account"><ShieldCheck size={19}/><span>{l('已验证','Verified','已驗證')} · {proof.provider==='google'&&'Google · '}{proof.label}</span></div>;
}

export function usePending(enabled:boolean) {
  const [proof,setProof]=useState<Pending|null>(null);
  const [expired,setExpired]=useState(false);
  useEffect(()=>{
    if(!enabled) return;
    let live=true,timer:number|undefined;
    setExpired(false);
    void communityApi<Pending>('','/auth/pending').then(data=>{
      if(!live) return;
      setProof(data);
      timer=window.setTimeout(()=>{setExpired(true);setProof(null);},Math.max(0,data.expires-Date.now()));
    }).catch(()=>{if(live)setExpired(true);});
    return ()=>{live=false;clearTimeout(timer);};
  },[enabled]);
  return {proof,expired};
}
