import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Check, KeyRound, Laptop, MonitorSmartphone, ShieldCheck, Smartphone } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { CommunityError, communityApi } from '../utils/communityApi';
import { returnMessage, startVerification, type Provider } from '../utils/signIn';
import { FactorPanel, SecurityAlerts, type Alert, type Factor } from './AccountGuard';
import { Passkeys, type KeyItem } from './Passkeys';
import { ConfirmGoogle, GoogleSignIn } from './GoogleSignIn';
import { PasswordField, ProviderIcon, Verified, usePending } from './AccountFields';
import { Back, Panel, Sheet, Spinner } from './Surface';

type Session={id:string;device:string;current:boolean;started:number;expires:number};
type Security={factor?:Factor;alerts?:Alert[];keys:KeyItem[];hasPassword:boolean;canModerate:boolean;google:boolean;links:{provider:Provider;label:string;linked:number}[];sessions:Session[]};
type Action={type:'password'|'confirm'}|{type:'link'|'unlink';provider:Provider}|{type:'revoke';id:string;device?:string};

export function SecurityPage() {
  const {l,language,go,authResult,notify,errorText,user,setCurrentUser}=useHub();
  const uid=user?.id;
  const unread=user?.security;
  const [data,setData]=useState<Security|null>(null);
  const [problem,report]=useState(returnMessage(authResult,l));
  const [action,setAction]=useState<Action|null>(authResult==='link'?{type:'confirm'}:null);
  const load=useCallback(async()=>{
    try {
      const security=await communityApi<Security>('','/security');
      setData(security);
      const count=security.alerts?.filter(x=>!x.acknowledged).length||0;
      setCurrentUser(prev=>prev&&prev.id===uid&&(prev.canModerate!==security.canModerate||prev.hasPassword!==security.hasPassword||prev.security!==count)?
        {...prev,security:count,canModerate:security.canModerate,hasPassword:security.hasPassword}:prev);
    }
    catch {report(errorText);}
  },[errorText,uid,setCurrentUser]);
  useEffect(()=>{
    void load();
    const check=()=>{if(!document.hidden) void load();};
    document.addEventListener('visibilitychange',check);
    return ()=>document.removeEventListener('visibilitychange',check);
  },[load,unread]);
  const date=(value:number)=>new Date(value).toLocaleString(language,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const external=data?.hasPassword===false;
  const others=!!data?.sessions.some(row=>!row.current);
  return <div className="security-page">
    <Back fallback={()=>go('personal')}/>
    <div className="security-title">
      <div className="shield-badge"><ShieldCheck size={28}/></div>
      <div><h1>{l('账号安全中心','Account security','帳號安全中心')}</h1>
        <p>{external?l('使用 Google 登录，可随时添加其他方式。','You sign in with Google. Add another option anytime.','使用 Google 登入，可隨時新增其他方式。'):data?.links.length?l('已开启密码找回','Account recovery enabled','已開啟密碼找回'):
          l('绑定一种登录方式，即可找回密码。','Link a sign-in method to enable recovery.','綁定一種登入方式，即可找回密碼。')}</p></div>
    </div>
    {problem&&<div role="alert" className="load-error">{problem}<button className="text-link" onClick={()=>{report('');void load();}}>
      {l('刷新','Refresh','重新整理')}</button></div>}
    {!data&&!problem&&<Spinner/>}
    {data&&<>
      <SecurityAlerts items={data.alerts||[]} refresh={load}/>
      {data.factor&&<FactorPanel factor={data.factor} external={external} refresh={load}/>}
      <Panel className="security-panel">
        <h2>{l('登录与找回','Sign-in and recovery','登入與找回')}</h2>
        {(['email','google','steam'] as const).map(provider=>{
          const link=data.links.find(r=>r.provider===provider);
          if(external&&!link)return null;
          if(provider==='google'&&!data.google&&!link) return null;
          return <div key={provider} className="security-row">
            <div className={'security-icon '+provider}><ProviderIcon provider={provider}/></div>
            <div className="security-detail">
              <strong>{provider==='email'?l('邮箱验证码','Email code','信箱驗證碼'):provider==='google'?'Google':'Steam'}
                {link&&<Check size={15}/>}</strong>
              <span>{link?link.label:provider==='email'?l('未绑定 · 支持 Gmail','Not linked · Gmail supported','未綁定 · 支援 Gmail'):l('未绑定','Not linked','未綁定')}</span>
              {link&&<small>{l('绑定于','Linked','綁定於')} {date(link.linked)}</small>}
            </div>
            {!external&&<button className={'btn '+(link?'soft':'solid')} onClick={()=>setAction({type:link?'unlink':'link',provider})}>
              {link?l('解绑','Unlink','解綁'):l('绑定','Link','綁定')}</button>}
          </div>;
        })}
        <div className="security-row">
          <div className="security-icon"><KeyRound size={19}/></div>
          <div className="security-detail"><strong>{l('账号密码','Password','帳號密碼')}</strong>
            <span>{external?l('可选，设置后可绑定邮箱、Steam 或解绑 Google。','Optional. Set a password to link email or Steam, or unlink Google.','選填，設定後可綁定信箱、Steam 或解除 Google 綁定。'):l('修改后将退出其他设备','Changing signs out other devices','修改後將登出其他裝置')}</span></div>
          <button className="btn soft" onClick={()=>setAction({type:'password'})}>{external?l('设置密码','Set up','設定密碼'):l('修改密码','Change','修改密碼')}</button>
        </div>
      </Panel>

      <Passkeys items={data.keys||[]} hasPassword={!external} refresh={load}/>
      <div className="safety-entries">
        <button className="pane security-entry" onClick={()=>go('privacy')}>
          <ShieldCheck size={20}/>{l('隐私与安全','Privacy & safety','隱私與安全')}<ArrowRight size={16}/>
        </button>
        {data.canModerate&&<button className="pane security-entry" onClick={()=>go('admin')}>
          <MonitorSmartphone size={20}/>{l('社区管理','Moderation','社群管理')}<ArrowRight size={16}/>
        </button>}
      </div>
      <Panel className="security-panel">
        <div className="devices-heading">
          <h2><MonitorSmartphone size={19}/>{l('登录设备','Devices','登入裝置')}<small>{data.sessions.length}</small></h2>
          {others&&<button className="text-link" onClick={()=>setAction({type:'revoke',id:'others'})}>
            {l('退出其他设备','Sign out others','登出其他裝置')}</button>}
        </div>
        {data.sessions.map(row=><div className="security-row" key={row.id}>
          <div className="security-icon">{/iPhone|iPad|Android/.test(row.device)?<Smartphone size={19}/>:<Laptop size={19}/>}</div>
          <div className="security-detail">
            <strong>{row.device}{row.current&&<em>{l('当前设备','This device','目前裝置')}</em>}</strong>
            <span>{l('登录于','Signed in','登入於')} {date(row.started)}</span>
            <small>{l('到期时间','Expires','到期時間')} {date(row.expires)}</small>
          </div>
          {!row.current&&<button className="btn soft" onClick={()=>setAction({type:'revoke',id:row.id,device:row.device})}>
            {l('退出','Sign out','登出')}</button>}
        </div>)}
      </Panel>
    </>}
    {action&&<SecurityDialog setup={external&&action.type==='password'} action={action} lastLink={data?.links.length===1} close={()=>setAction(null)} done={message=>{
      setAction(null);report('');notify(message);void load();
    }}/>}
  </div>;
}

function SecurityDialog({action,setup,lastLink,close,done}:{
  setup:boolean;
  action:Action;lastLink:boolean;close:()=>void;done:(message:string)=>void;
}) {
  const {l,errorText}=useHub();
  const [username,setUsername]=useState('');
  const [approved,approve]=useState(false);
  const [password,setPassword]=useState('');
  const [next,setNext]=useState('');
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const changing=action.type==='password',binding=action.type==='link',unlink=action.type==='unlink';
  const proving=action.type==='confirm',revoke=action.type==='revoke';
  const {proof,expired}=usePending(proving);
  const provider='provider' in action?action.provider:proof?.provider;
  const label=provider==='steam'?'Steam':provider==='google'?'Google':l('邮箱','email','信箱');
  const others=revoke && action.id==='others';
  const title=setup?l('设置账号密码','Set up password sign-in','設定帳號密碼'):changing?l('修改密码','Change password','修改密碼'):
    revoke?(others?l('退出其他设备','Sign out other devices','登出其他裝置'):l('退出设备','Sign out device','登出裝置')):
    proving?l('确认绑定','Confirm link','確認綁定'):
    unlink?l('解绑','Unlink ','解綁')+label:l('绑定','Link ','綁定')+label;
  function cancel() {
    if(busy) return;
    if(proving) void communityApi('','/auth/cancel',{}).catch(()=>{});
    close();
  }
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(busy||binding&&provider==='google'||setup&&!approved)return;
    if(changing && next!==confirm) return setError(l('两次输入的密码不一致。','Passwords do not match.','兩次輸入的密碼不一致。'));
    if(changing && next===password) return setError(l('新密码需与旧密码不同。','Choose a different password.','新密碼需與舊密碼不同。'));
    setError('');
    setBusy(true);
    try {
      if(binding) {
        if(action.provider!=='google') await startVerification(action.provider,'link');
        return;
      }
      if(revoke) {
        await communityApi('','/security/revoke',{id:action.id});
        done(l('已退出所选设备','Devices signed out','已登出所選裝置'));
      } else if(changing) {
        await communityApi('','/security/password',{currentPassword:password,password:next,username:setup?username.trim():undefined});
        done(setup?l('账号密码已设置，其他设备已退出','Password sign-in ready. Other devices signed out.','帳號密碼已設定，已登出其他裝置。'):l('密码已修改，其他设备已退出','Password changed. Other devices signed out.','密碼已修改，其他裝置已登出'));
      } else if(unlink) {
        await communityApi('','/security/unlink',{provider,password});
        done(l('已解绑，其他设备已退出','Unlinked. Other devices signed out.','已解綁，其他裝置已登出'));
      } else {
        await communityApi('','/security/link',{password});
        done(l('绑定成功','Account linked','綁定成功'));
      }
    } catch(err) {
      setBusy(false);
      const status=err instanceof CommunityError?err.status:0;
      if(status===403)approve(false);
      setError(setup&&status===409?l('登录名已被使用，请换一个。','This username is taken. Choose another.','登入名稱已被使用，請更換。'):
        setup&&status===403?l('请重新确认 Google 身份。','Verify your Google account again.','請重新確認 Google 帳號。'):status===403?l('当前密码有误。','Incorrect current password.','目前密碼有誤。'):
        status===409?returnMessage('conflict',l):status===410?returnMessage('expired',l):
        status===429?l('操作过于频繁，请稍后再试。','Please wait before trying again.','操作過於頻繁，請稍後再試。'):errorText);
    }
  }

  return <Sheet title={title} onClose={cancel} className="auth-sheet">
    <form className="stack" onSubmit={submit}>
      {binding&&provider==='google'&&<>
        <p>{l('选择你的 Google 账号，再用当前 WASD 密码确认绑定。','Choose your Google account and confirm with your current WASD password.','選擇你的 Google 帳號，再用目前的 WASD 密碼確認綁定。')}</p>
        <GoogleSignIn purpose="link" busy={busy} setBusy={setBusy}/>
      </>}
      {binding&&provider!=='google'&&<p>{provider==='email'
        ?l('在 Cloudflare 验证页输入 Gmail 或其他邮箱，再填写收到的一次性验证码。返回后，用当前 WASD 密码确认绑定。','Enter your email and code on Cloudflare, then confirm with your WASD password here.','在 Cloudflare 驗證頁輸入信箱和收到的一次性驗證碼。返回後，用目前的 WASD 密碼確認綁定。')
        :l('前往 Steam 官方页面授权。返回后，用当前 WASD 密码确认绑定。','Sign in on Steam, then confirm with your WASD password here.','前往 Steam 官方頁面授權。返回後，用目前的 WASD 密碼確認綁定。')}</p>}
      {proving&&(expired||proof&&proof.purpose!=='link'?<p role="alert">{returnMessage('expired',l)}</p>:
        proof?<><Verified proof={proof}/><p>{l('请确认这是你的账号。绑定后可用它登录和找回密码。','Check the identity above. It will be able to sign in and reset your password.','請確認這是你的帳號。綁定後可用它登入和找回密碼。')}</p></>:<Spinner/>)}
      {unlink&&<p>{lastLink?
        l('这是最后一种找回方式。解绑后将无法找回密码，其他设备也会退出。','This is your last recovery method. Unlinking disables recovery and signs out other devices.','這是最後一種找回方式。解綁後將無法找回密碼，其他裝置也會登出。'):
        l('解绑后，该方式无法再登录或找回密码，其他设备也会退出。','This method will no longer work for sign-in or recovery. Other devices will be signed out.','解綁後，此方式無法再登入或找回密碼，其他裝置也會登出。')}</p>}
      {revoke&&<p>{others?l('仅保留当前设备的登录状态。','Only this device will remain signed in.','僅保留目前裝置的登入狀態。'):
        l('此设备需要重新登录。','This device must sign in again.','此裝置需要重新登入。')} {action.device}</p>}
      {changing&&<p>{l('修改后，其他设备需要重新登录。','Other devices will need to sign in again.','修改後，其他裝置需要重新登入。')}</p>}
      {setup&&<label>{l('WASD 登录名','WASD username','WASD 登入名稱')}
        <input className="field" autoComplete="username" autoCapitalize="off" required minLength={3} maxLength={40}
          pattern="[A-Za-z0-9_]{3,40}" value={username} onChange={e=>setUsername(e.target.value)} placeholder="player_2026"/>
        <small>{l('3–40 位英文字母、数字或下划线','3–40 letters, numbers or underscores','3–40 位英文字母、數字或底線')}</small>
      </label>}
      {((changing&&!setup)||unlink||proving&&proof?.purpose==='link')&&<PasswordField label={l('当前 WASD 密码','Current WASD password','目前 WASD 密碼')} value={password} onChange={setPassword}/>}
      {changing&&<>
        <PasswordField label={l('新密码','New password','新密碼')} value={next} onChange={setNext} fresh/>
        <PasswordField label={l('确认新密码','Confirm new password','確認新密碼')} value={confirm} onChange={setConfirm} fresh/>
      </>}
      {setup&&<ConfirmGoogle action="setup" busy={busy} setBusy={setBusy} approved={approved} onChange={approve}/>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      {!(binding&&provider==='google')&&<button className={'btn '+(unlink||revoke?'danger':'solid')} disabled={busy||setup&&!approved||proving&&(expired||proof?.purpose!=='link')}>
        {busy&&<Spinner/>}{binding?<>{l('前往验证','Continue','前往驗證')}<ArrowRight size={17}/></>:title}
      </button>}
      <button type="button" className="text-link" disabled={busy} onClick={cancel}>{l('取消','Cancel','取消')}</button>
    </form>
  </Sheet>;
}
