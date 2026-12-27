import { useState, type FormEvent } from 'react';
import { ArrowLeft, LogIn, UserPlus } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { CommunityError } from '../utils/communityApi';
import { gameFor, gameTitle } from '../utils/games';
import { Sheet, Spinner } from './Surface';
import { Wordmark } from './Navigation';

type Step='welcome'|'login'|'signup'|'claim';
export function AuthDialog() {
  const {modal,close,l,language}=useHub();
  const {t}=useLanguage();
  const {login,siteAvailable}=useUser();
  const params=new URLSearchParams(location.search);
  const invite=gameFor(params.get('game')||'');
  const [step,change]=useState<Step>(modal==='signup' ? (siteAvailable?'claim':'signup'):'welcome');
  const [email,setEmail]=useState('');
  const [name,setName]=useState('');
  const [password,setPassword]=useState('');
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const signup=step==='signup',claim=step==='claim';
  const title=step==='welcome'?l('加入 WASD','Join WASD','加入 WASD'):claim?l('创建玩家资料','Create a player profile','建立玩家資料'):signup?t('auth.signup'):t('auth.login');
  const jump=(next:Step)=>{setError('');setPassword('');change(next);};
  const label=l('使用 ChatGPT 继续','Continue with ChatGPT','使用 ChatGPT 繼續');
  params.set('via','chatgpt');
  const returnTo='/?'+params.toString()+location.hash;
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(pending || step==='welcome') return;
    setPending(true);
    setError('');
    try {
      await login(step,claim?{name:name.trim()}:{email:email.trim(),name:name.trim(),password});
    } catch(err) {
      const status=err instanceof CommunityError?err.status:0;
      setError(status===409?l('账号已注册，请直接登录。','That account exists. Sign in instead.','帳號已註冊，請直接登入。'):
        status===429?l('操作太频繁，请稍后再试。','Too many attempts. Try again shortly.','操作太頻繁，請稍後再試。'):
        status===400?l('请使用 3 至 40 位字母、数字或下划线作为登录名，密码至少 8 位。','Use a 3–40 character login and a password of at least 8 characters.','請使用 3 至 40 位英數字或底線作為帳號，密碼至少 8 位。'):
        status===401?l('账号或密码有误。','Check your username and password.','帳號或密碼有誤。'):
        l('连接失败，请允许本站使用 Cookie 后再试。','Allow cookies for WASD and try again.','連線失敗，請允許本站使用 Cookie 後再試。'));
    } finally {setPending(false);}
  }
  return <Sheet title={title} className="auth-sheet" onClose={()=>{if(!pending)close();}}>
    {step==='welcome'?<>
      <div className="auth-cover"><Wordmark/></div>
      <div className="stack">
        {invite&&<p>{l('登录后一起玩','Sign in to play','登入後一起玩')} {gameTitle(invite,language)} · {t(params.get('mode')==='competitive'?'duo.competitive':'duo.casual')}</p>}
        <button className="btn solid" onClick={()=>jump('signup')}><UserPlus size={17}/>{t('auth.signup')}</button>
        <button className="btn soft" onClick={()=>jump('login')}><LogIn size={17}/>{t('auth.login')}</button>
        {siteAvailable?<button className="text-link" onClick={()=>jump('claim')}>{label}</button>:
          <a className="text-link" href={'/signin-with-chatgpt?return_to='+encodeURIComponent(returnTo)} target="_top">{label}</a>}
      </div>
    </>:<form className="stack" onSubmit={submit}>
      {(signup||claim)&&<label>{l('玩家昵称','Public nickname','玩家暱稱')}
        <input className="field" required maxLength={24} value={name} onChange={e=>setName(e.target.value)} autoComplete="nickname"
          placeholder={l('队友会看到这个名字','What teammates will see','隊友會看到這個名字')}/></label>}
      {!claim&&<>
        <label>{l('WASD 账号','WASD username','WASD 帳號')}
          <input className="field" required minLength={3} maxLength={254} type="text" value={email} autoCapitalize="off" spellCheck={false}
            autoComplete="username" onChange={e=>setEmail(e.target.value)} placeholder={l('如 player_2026','e.g. player_2026','如 player_2026')}/>
          {signup&&<small>{l('3–40 位英文字母、数字或下划线，无需邮箱。','3–40 letters, numbers or underscores. No email needed.','3–40 位英文字母、數字或底線，無需信箱。')}</small>}</label>
        <label>{t('auth.password')}
          <input className="field" required minLength={8} maxLength={128} type="password" value={password}
            autoComplete={signup?'new-password':'current-password'} onChange={e=>setPassword(e.target.value)}
            placeholder={l('至少 8 个字符','At least 8 characters','至少 8 個字元')}/></label>
      </>}
      {signup&&<small>{l('请为 WASD 使用独立密码并保存好，暂不支持邮件找回。','Use a unique password and keep it safe. No email recovery.','請為 WASD 使用獨立密碼並妥善保存，暫不支援郵件找回。')}</small>}
      {claim&&<p>{l('用当前 ChatGPT 身份创建 WASD 资料，仅展示你的玩家昵称。','Create a WASD profile with this ChatGPT identity. Only the nickname appears publicly.','以目前 ChatGPT 身分建立 WASD 資料，僅顯示玩家暱稱。')}</p>}
      <button className="btn solid" disabled={pending||((claim||signup)&&!name.trim())}>{pending&&<Spinner/>}{title}</button>
      <div className="between">
        <button type="button" className="text-link" disabled={pending} onClick={()=>jump('welcome')}><ArrowLeft size={14}/>{t('common.back')}</button>
        <button type="button" className="text-link" disabled={pending} onClick={()=>jump(signup||claim?'login':'signup')}>{signup||claim?t('auth.login'):t('auth.signup')}</button>
      </div>
    </form>}
    {error&&<p role="alert" className="form-error">{error}</p>}
  </Sheet>;
}
