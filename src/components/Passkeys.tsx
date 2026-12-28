import {useState,type FormEvent} from 'react';
import {Fingerprint,KeyRound,Plus} from 'lucide-react';
import {browserSupportsWebAuthn,startAuthentication,startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,type PublicKeyCredentialRequestOptionsJSON} from '@simplewebauthn/browser';
import {useHub} from '../contexts/HubContext';
import {useUser} from '../contexts/UserContext';
import {communityApi,CommunityError} from '../utils/communityApi';
import {PasswordField} from './AccountFields';
import {ConfirmGoogle} from './GoogleSignIn';
import {Panel,Sheet,Spinner} from './Surface';

export type KeyItem={id:string;label:string;created:number;used:number|null};
const supported=()=>window.isSecureContext&&browserSupportsWebAuthn();
function usePasskeyError(){
  const {l}=useHub();
  return (err:unknown)=>{
    const code=err instanceof CommunityError?err.status:0;
    if(code===423)return l('账号已被暂时停用。','Account temporarily suspended.','帳號已暫時停用。');
    if(code===429)return l('操作太频繁，请稍后再试。','Please wait and try again.','操作太頻繁，請稍後再試。');
    if(code===410)return l('操作已过期，请重试。','Request expired. Try again.','操作已逾時，請重試。');
    if(code===409||(err instanceof Error&&err.name==='InvalidStateError'))return l('密钥已存在或状态已变化，请刷新。','Key already exists or has changed. Refresh and try again.','金鑰已存在或狀態已變更，請重新整理。');
    if(code===403)return l('身份验证未通过，请检查账号或使用其他登录方式。','Verification failed. Check your account or try another sign-in method.','驗證未通過，請確認帳號或改用其他登入方式。');
    return l('未完成通行密钥验证。可以重试或使用其他登录方式。','Passkey verification was cancelled or unavailable. Retry or use another sign-in method.','未完成通行金鑰驗證，請重試或使用其他登入方式。');
  };
}

export function PasskeyLogin({busy,setBusy,remember,onError,onGate}:{
  busy:boolean;setBusy:(v:boolean)=>void;remember:boolean;onError:(v:string)=>void;onGate:(v:'second'|'appeal')=>void;
}){
  const {l}=useHub(),{login}=useUser();
  const message=usePasskeyError();
  if(!supported())return null;
  async function signIn(){
    if(busy)return;
    setBusy(true);onError('');
    try{
      const optionsJSON=await communityApi<PublicKeyCredentialRequestOptionsJSON>('','/auth/passkey/options',{remember});
      const response=await startAuthentication({optionsJSON});
      if(await login('passkey',{response})==='second')onGate('second');
    }catch(err){
      setBusy(false);
      if(err instanceof CommunityError&&err.status===423)onGate('appeal');
      else onError(message(err));
    }
  }
  return <button type="button" className="btn soft provider-button key-signin" disabled={busy} onClick={signIn}>
    <Fingerprint size={19}/>{l('使用通行密钥登录','Sign in with a passkey','使用通行金鑰登入')}
  </button>;
}

export function Passkeys({items,hasPassword,refresh}:{items:KeyItem[];hasPassword:boolean;refresh:()=>void}){
  const {l,language,notify}=useHub();
  const [task,choose]=useState<KeyItem|'add'>();
  const [busy,setBusy]=useState(false),[approved,approve]=useState(false);
  const [label,setLabel]=useState(''),[password,setPassword]=useState(''),[error,fail]=useState('');
  const message=usePasskeyError(),adding=task==='add';
  const date=(n:number)=>new Date(n).toLocaleDateString(language);
  function open(next?:KeyItem|'add'){
    choose(next);fail('');setPassword('');approve(false);setLabel('');
  }
  async function submit(e:FormEvent){
    e.preventDefault();
    if(!task||busy||(!hasPassword&&!approved))return;
    setBusy(true);fail('');
    try{
      if(task==='add'){
        const optionsJSON=await communityApi<PublicKeyCredentialCreationOptionsJSON>('','/security/passkeys/options',{label:label.trim(),password});
        const response=await startRegistration({optionsJSON});
        await communityApi('','/security/passkeys/register',{response});
        notify(l('通行密钥已添加','Passkey added','通行金鑰已新增'));
      }else{
        await communityApi('','/security/passkeys/remove',{id:task.id,password});
        notify(l('密钥已移除，已退出其他设备','Passkey removed. Other devices signed out.','金鑰已移除，已登出其他裝置'));
      }
      open();refresh();
    }catch(err){approve(false);fail(message(err));}
    finally{setBusy(false);}
  }
  return <Panel className="security-panel passkey-panel">
    <div className="devices-heading">
      <h2><Fingerprint size={20}/>{l('通行密钥','Passkeys','通行金鑰')}<small>{items.length}/8</small></h2>
      {supported()&&items.length<8&&<button type="button" className="text-link" onClick={()=>open('add')}>
        <Plus size={16}/>{l('添加密钥','Add key','新增金鑰')}</button>}
    </div>
    <p className="privacy-note">{supported()?
      l('用面容、指纹或设备 PIN 登录。生物识别信息只在设备上处理。','Use your face, fingerprint or device PIN. Biometric data stays on your device.','使用臉部、指紋或裝置 PIN 登入，生物辨識資訊只在裝置上處理。'):
      l('当前浏览器不支持创建通行密钥，请在系统浏览器打开。','Open in a supported browser to add a passkey.','請用支援通行金鑰的系統瀏覽器開啟。')}</p>
    {items.map(k=><div key={k.id} className="security-row">
      <div className="security-icon"><KeyRound size={19}/></div>
      <div className="security-detail"><strong>{k.label}</strong><span>{l('添加于','Added','新增於')} {date(k.created)}</span>
        <small>{k.used?l('上次使用','Last used','上次使用')+' '+date(k.used):l('尚未使用','Not used yet','尚未使用')}</small></div>
      <button className="btn soft" onClick={()=>open(k)}>{l('移除','Remove','移除')}</button>
    </div>)}
    {task&&<Sheet className="auth-sheet" title={adding?l('添加通行密钥','Add a passkey','新增通行金鑰'):l('移除通行密钥','Remove passkey','移除通行金鑰')} onClose={()=>{if(!busy)open();}}>
      <form className="stack" onSubmit={submit}>
        {task==='add'?<label>{l('密钥名称','Key name','金鑰名稱')}
          <input className="field" required maxLength={40} autoComplete="off" value={label} onChange={e=>setLabel(e.target.value)}
            placeholder={l('例如，我的手机','For example, my phone','例如，我的手機')}/></label>:
          <><strong className="safe-wrap">{task.label}</strong>
          <p>{l('这把密钥将无法再登录 WASD，其他设备也会退出。设备上的副本可在系统设置中删除。','This key will stop working for WASD and other sessions will end. You can delete the device copy in system settings.','此金鑰將無法再登入，其他裝置也會登出。裝置上的副本可在系統設定中刪除。')}</p></>}
        {hasPassword?<PasswordField label={l('当前 WASD 密码','Current WASD password','目前 WASD 密碼')} value={password} onChange={setPassword}/>:
          <ConfirmGoogle action={adding?'passkey-add':'passkey-remove'} busy={busy} setBusy={setBusy} approved={approved} onChange={approve}/>}
        {error&&<p role="alert" className="form-error">{error}</p>}
        <button className={'btn '+(adding?'solid':'danger')} disabled={busy||(adding&&!label.trim())||(!hasPassword&&!approved)}>
          {busy?<Spinner/>:<Fingerprint size={17}/>}{adding?l('继续并创建','Continue','繼續建立'):l('确认移除','Confirm removal','確認移除')}</button>
      </form>
    </Sheet>}
  </Panel>;
}
