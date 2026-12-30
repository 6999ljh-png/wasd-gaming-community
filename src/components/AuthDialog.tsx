import { useId, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ChevronRight, LockKeyhole, MailCheck } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { CommunityError, communityApi } from '../utils/communityApi';
import { returnMessage, startVerification, type RedirectProvider } from '../utils/signIn';
import { gameFor, gameTitle } from '../utils/games';
import { Sheet, Spinner } from './Surface';
import { useBotCheck } from './BotCheck';
import { FactorInput } from './AccountGuard';
import { AppealForm } from './Appeals';
import { PasskeyLogin } from './Passkeys';
import { GoogleSignIn } from './GoogleSignIn';
import { PasswordField, ProviderIcon, Verified, usePending } from './AccountFields';

type Step='login'|'signup'|'recover'|'finish'|'reset';
export function AuthDialog() {
  const {modal,close,l,language,authResult}=useHub();
  const {t}=useLanguage();
  const {login}=useUser();
  const params=new URLSearchParams(location.search);
  const invite=gameFor(params.get('game')||'');
  const [step,change]=useState<Step>(authResult==='finish'||authResult==='reset'?authResult:
    authResult==='unbound'?'recover':modal==='signup'?'signup':'login');
  const [choice,setCreate]=useState<boolean>();
  const [email,setEmail]=useState('');
  const [name,setName]=useState('');
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const confirmField=useRef<HTMLInputElement>(null);
  const [mismatch,setMismatch]=useState(false);
  const errorId=useId(), usernameHint=useId();
  const [gate,setGate]=useState(authResult==='second'||authResult==='appeal'?authResult:'');
  const [inline,showCode]=useState(false),[code,setCode]=useState('');
  const [remember,setRemember]=useState(true);
  const [error,setError]=useState(returnMessage(authResult,l));
  const [pending,setPending]=useState(false);
  const finish=step==='finish',reset=step==='reset',recover=step==='recover',proofStep=finish||reset;
  const {proof,expired}=usePending(proofStep);
  const create=choice??(finish&&proof?.provider==='google');
  const quick=finish&&create&&proof?.provider==='google';
  const initial=reset&&proof?.needsUsername;
  const signup=step==='signup'||(finish && create);
  const bot=useBotCheck(gate||recover||reset||(finish&&(!proof||expired||proof.purpose!=='finish'))?null:signup?'signup':'login');
  const title=quick?l('欢迎加入 WASD','Welcome to WASD','歡迎加入 WASD'):
    initial?l('设置账号密码','Set up password sign-in','設定帳號密碼'):reset?l('设置新密码','Choose a new password','設定新密碼'):
    recover?l('找回密码','Recover password','找回密碼'):
    finish?l('关联 WASD 账号','Link your WASD account','關聯 WASD 帳號'):
    signup?l('注册 WASD','Join WASD','註冊 WASD'):l('登录 WASD','Sign in to WASD','登入 WASD');
  const action=quick?l('创建账号并进入','Create account and continue','建立帳號並進入'):
    initial?l('设置并登录','Save and sign in','設定並登入'):reset?l('重设密码并登录','Reset password and sign in','重設密碼並登入'):
    finish?(create?l('注册并绑定','Create and link','註冊並綁定'):l('绑定并登录','Link and sign in','綁定並登入')):
    signup?t('auth.signup'):t('auth.login');
  function clearPasswords() {setPassword('');setConfirm('');setError('');setMismatch(false);}
  function switchAccount(next:boolean){
    if(create===next)return;
    clearPasswords();
    showCode(false);setCode('');
    setCreate(next);
  }
  function cancelProof() {
    if(gate)void communityApi('','/auth/cancel',{}).catch(()=>{});
    if(proofStep) void communityApi('','/auth/cancel',{}).catch(()=>{});
  }
  function jump(next:Step) {
    cancelProof();
    clearPasswords();
    setGate('');showCode(false);setCode('');
    change(next);
  }
  function checkpoint(value:'second'|'appeal'){
    clearPasswords();setCode('');setGate(value);setPending(false);
  }
  function failure(err:unknown) {
    const status=err instanceof CommunityError?err.status:0;
    if(status===423&&!proofStep){checkpoint('appeal');return;}
    if(status===412&&proofStep){showCode(true);setPending(false);return;}
    setError(status===406?l('请换一个公开昵称。','Choose another display name.','請換一個公開暱稱。'):
      status===422?l('验证码有误或已用过，请换用新的验证码。','Invalid or used code. Enter a fresh code.','驗證碼錯誤或已用過，請改用新的驗證碼。'):
      status===428?l('请完成安全验证后重试。','Complete the security check and retry.','請完成安全驗證後重試。'):
      status===423?l('账号已被暂时停用。','This account is temporarily suspended.','帳號已被暫時停用。'):
      status===503?l('服务暂时不可用，请稍后重试。','Service unavailable. Try again soon.','服務暫時不可用，請稍後重試。'):
      status===409?(signup||initial?l('账号已注册，请换个登录名或使用已有账号。','This username is taken. Choose another or use your existing account.','帳號已註冊，請更換登入名稱或使用已有帳號。'):
      l('账号或绑定状态已变化，请重新登录。','Account or link changed. Please sign in again.','帳號或綁定狀態已變更，請重新登入。')):
      status===410?returnMessage('expired',l):
      status===429?l('操作太频繁，请稍后再试。','Too many attempts. Try again shortly.','操作太頻繁，請稍後再試。'):
      status===400?l('请检查登录名和密码格式。','Check the username and password format.','請檢查登入名稱和密碼格式。'):
      status===401?l('账号或密码有误。','Check your username and password.','帳號或密碼有誤。'):
      l('连接失败，请允许本站使用 Cookie 后再试。','Allow cookies for WASD and try again.','連線失敗，請允許本站使用 Cookie 後再試。'));
    setPending(false);
  }

  async function verify(provider:RedirectProvider) {
    setPending(true);
    setError('');
    try { await startVerification(provider,recover?'reset':'login',remember); }
    catch(err) {failure(err);}
  }
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(pending || recover || bot.pending) return;
    if(!quick&&(signup||reset)&&password!==confirm) {
      setError('');
      setMismatch(true);
      confirmField.current?.focus();
      return;
    }
    setPending(true);
    setError('');
    try {
      const next=await login(step,quick?{quick:true,create:true,name:name.trim(),turnstile:bot.turnstile}:
        reset?{password,code,username:initial?email.trim():undefined}:
        {email:email.trim(),name:name.trim(),password,remember,create,code,turnstile:bot.turnstile});
      if(next==='second')checkpoint(next);
    } catch(err) {bot.onFailure(err);failure(err);}
  }
  const back=<button type="button" className="text-link auth-back" disabled={pending} onClick={()=>jump('login')}>
    <ArrowLeft size={15}/>{l('返回登录','Back to sign in','返回登入')}</button>;
  if(gate){
    const second=gate==='second';
    return <Sheet className="auth-sheet" title={second?l('双重验证','Two-step verification','雙重驗證'):l('账号申诉','Account appeal','帳號申訴')}
      onClose={()=>{if(!pending){cancelProof();close();}}}>
      {second?<form className="stack" onSubmit={async e=>{
        e.preventDefault();
        if(pending)return;
        setPending(true);setError('');
        try{await login('second',{code});}catch(err){setCode('');failure(err);}
      }}>
        <p>{l('请在 3 分钟内输入验证器中的 WASD 动态码。','Enter your WASD authenticator code within 3 minutes.','請在 3 分鐘內輸入驗證器中的 WASD 動態碼。')}</p>
        <FactorInput value={code} onChange={setCode}/>
        {error&&<p className="form-error" role="alert">{error}</p>}
        <button className="btn solid" disabled={pending||!code.trim()}>{pending&&<Spinner/>}{l('验证并登录','Verify and sign in','驗證並登入')}</button>
        {back}
      </form>:<div className="stack"><AppealForm kind="ban"/>{back}</div>}
    </Sheet>;
  }
  const providers=(['email','steam'] as const).map(provider=>{
    const mail=provider==='email';
    return <button type="button" key={provider} className={'btn soft provider-button '+provider} disabled={pending}
      onClick={()=>verify(provider)}>
      <ProviderIcon provider={provider}/>
      {recover?(mail?l('通过邮箱验证码找回','Use an email code','透過信箱驗證碼找回'):l('通过 Steam 找回','Use Steam','透過 Steam 找回')):
        (mail?l('邮箱验证码','Email code','信箱驗證碼'):l('Steam 登录','Steam login','Steam 登入'))}
      {recover&&<ChevronRight size={16}/>}
    </button>;
  });
  const google=<GoogleSignIn purpose={recover?'reset':'login'} remember={remember} busy={pending} setBusy={setPending}
    fallback={<button type="button" className="btn soft provider-button gmail" disabled={pending} onClick={()=>verify('gmail')}>
      <MailCheck size={19}/>
      {recover?l('通过 Gmail 验证码找回','Use a Gmail code','透過 Gmail 驗證碼找回'):
        l('使用 Gmail 验证码登录','Sign in with a Gmail code','使用 Gmail 驗證碼登入')}
      {recover&&<ChevronRight size={16}/>}
    </button>}/>;
  return <Sheet title={title} className="auth-sheet" onClose={()=>{if(!pending){cancelProof();close();}}}>
    {invite&&!proofStep&&!recover&&<p className="auth-invite">{l('登录后一起玩','Sign in to play','登入後一起玩')} {gameTitle(invite,language)} · {t(params.get('mode')==='competitive'?'duo.competitive':'duo.casual')}</p>}
    {recover?<div className="stack recover">
      <p>{l('选择你已绑定的登录方式，验证后设置新密码。','Verify a linked sign-in method to choose a new password.','選擇你已綁定的登入方式，驗證後設定新密碼。')}</p>
      {google}
      {providers}
      <small>{l('邮箱验证码由 Cloudflare 发送。旧账号需先在安全中心绑定，才能用此方式找回。','Cloudflare sends email codes. Recovery requires a previously linked identity.','信箱驗證碼由 Cloudflare 傳送。舊帳號需先在安全中心綁定，才能使用此方式找回。')}</small>
      {back}
    </div>:proofStep&&(!proof||expired||proof.purpose!==step)?<div className="stack">
      {expired||proof?<p role="alert">{returnMessage('expired',l)}</p>:<Spinner/>}{back}
    </div>:<form className="stack" onSubmit={submit}>
      {proofStep&&proof&&<Verified proof={proof}/>}
      {finish&&<>
        <p>{quick?l('选个昵称就能开始，以后用 Google 登录。已有 WASD 账号？请切换到「已有账号」保留原资料。','Choose a nickname and sign in with Google next time. Select Existing account to keep your profile.','選個暱稱就能開始。已有帳號請切換至「已有帳號」保留原資料。'):l('首次使用此方式登录。绑定已有账号可保留好友、帖子和游戏记录。','First time here? Link your existing account to keep your friends, posts and games.','首次使用此方式登入。綁定已有帳號可保留好友、貼文和遊戲紀錄。')}</p>
        <div className="account-switch">
          <button type="button" aria-pressed={!create} disabled={pending} onClick={()=>switchAccount(false)}>{l('已有账号','Existing account','已有帳號')}</button>
          <button type="button" aria-pressed={create} disabled={pending} onClick={()=>switchAccount(true)}>{l('新建账号','New account','新增帳號')}</button>
        </div>
      </>}
      {reset&&<p>{l('通过找回功能设置密码会退出所有旧设备，并移除已有通行密钥。','Recovery signs out all devices and removes existing passkeys.','透過找回功能設定密碼會登出所有舊裝置，並移除既有通行金鑰。')}</p>}
      {signup&&<label>{l('玩家昵称','Public nickname','玩家暱稱')}
        <input className="field" required maxLength={24} value={name} onChange={e=>setName(e.target.value)} autoComplete="nickname"
          placeholder={l('队友会看到这个名字','What teammates will see','隊友會看到這個名字')}/></label>}
      {!quick&&(!reset||initial)&&<label><span id={usernameHint+'-label'}>{l('WASD 账号','WASD username','WASD 帳號')}</span>
        <input className="field" required minLength={3} maxLength={signup||initial?40:254} value={email} autoCapitalize="off" spellCheck={false}
          aria-labelledby={usernameHint+'-label'} aria-describedby={signup||initial?usernameHint:undefined}
          autoComplete="username" pattern={signup||initial?'[A-Za-z0-9_]{3,40}':undefined} onChange={e=>{
            setEmail(e.target.value);
            if(finish&&inline){showCode(false);setCode('');setError('');}
          }}
          placeholder={signup||initial?l('如 player_2026','e.g. player_2026','如 player_2026'):l('输入登录名','Enter your username','輸入登入名稱')}/>
        {(signup||initial)&&<small id={usernameHint}>{l('3–40 位英文字母、数字或下划线','3–40 letters, numbers or underscores','3–40 位英文字母、數字或底線')}</small>}</label>}
      {!quick&&<PasswordField key={step+String(create)} label={reset?l('新密码','New password','新密碼'):t('auth.password')}
        value={password} onChange={value=>{setMismatch(false);setPassword(value);}} fresh={signup||reset}/>}
      {!quick&&(signup||reset)&&<PasswordField label={l('确认密码','Confirm password','確認密碼')} value={confirm}
        inputRef={confirmField} errorId={mismatch?errorId:undefined}
        onChange={value=>{setMismatch(false);setConfirm(value);}} fresh/>}
      {inline&&!signup&&<FactorInput value={code} onChange={setCode}/>}
      {!proofStep&&<div className="between auth-options">
        <label className="stay-signed"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>{l('记住我 30 天','Remember me for 30 days','記住我 30 天')}</label>
        {!signup&&<button type="button" className="text-link" disabled={pending} onClick={()=>jump('recover')}>{l('忘记密码？','Forgot password?','忘記密碼？')}</button>}
      </div>}
      {signup&&!finish&&<small>{l('注册后请在安全中心绑定找回方式。','Add a recovery method in Account security after signup.','註冊後請在安全中心綁定找回方式。')}</small>}
      {bot.check}
      {mismatch?<p role="alert" className="form-error" id={errorId}>
        {l('两次输入的密码不一致。','Passwords do not match.','兩次輸入的密碼不一致。')}
      </p>:error&&<p role="alert" className="form-error">{error}</p>}
      <button className="btn solid" disabled={pending||bot.pending||(signup&&!name.trim())}>{pending?<Spinner/>:reset&&<LockKeyhole size={16}/>}{action}</button>
      {step==='login'?<>
        <div className="auth-divider">{l('其他登录方式','Other ways to sign in','其他登入方式')}</div>
        {google}
        <PasskeyLogin remember={remember} busy={pending} setBusy={setPending} onError={setError} onGate={checkpoint}/>
        <div className="provider-actions">{providers}</div>
        <div className="auth-join">{l('还没有账号？','New to WASD?','還沒有帳號？')}
          <button type="button" className="text-link" disabled={pending} onClick={()=>jump('signup')}>{l('注册账号','Create account','註冊帳號')}</button>
        </div>
      </>:back}
    </form>}
    {recover&&error&&<p role="alert" className="form-error">{error}</p>}
  </Sheet>;
}
