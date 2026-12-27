import { useState, type FormEvent } from 'react';
import { ArrowLeft, LogIn, Mail } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { getSupabaseClient } from '../utils/supabase/client';
import { standalone, sample } from '../utils/runtime';
import { CommunityError } from '../utils/communityApi';
import { Sheet, Spinner } from './Surface';
import { Wordmark } from './Navigation';

type Step = 'welcome'|'login'|'signup'|'forgot'|'password';
export function AuthDialog() {
  const { modal, close, api, l, notify } = useHub();
  const { t } = useLanguage();
  const { restoreSession, localLogin } = useUser();
  const [step, change] = useState<Step>(modal === 'password' ? 'password' : modal === 'signup' ? 'signup' : 'welcome');
  const [email,setEmail] = useState('');
  const [name,setName] = useState('');
  const [password,setPassword] = useState('');
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  const [sent,setSent] = useState(false);
  const signup = step === 'signup';
  const reset = step === 'password';
  const forgot = step === 'forgot';
  const title = step === 'welcome' ? l('加入 WASD','Join WASD','加入 WASD') : signup ? t('auth.signup')
    : reset ? l('设置新密码','Set a new password','設定新密碼') : forgot ? l('重置密码','Reset password','重設密碼') : t('auth.login');
  const jump = (next:Step) => { setError(''); setPassword(''); change(next); };
  async function submit(e?:FormEvent) {
    e?.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      if (standalone) {
        const action = step === 'welcome' ? 'demo' : signup ? 'signup' : 'login';
        if (!await localLogin(action, { email:email.trim(), password, name:name.trim() })) setError(t('auth.fetchUserError'));
        return;
      }
      const { auth } = getSupabaseClient();
      if (forgot || reset) {
        const {error} = reset ? await auth.updateUser({ password }) :
          await auth.resetPasswordForEmail(email.trim(), { redirectTo:location.origin + '/' });
        if (error) throw error;
        notify(reset ? l('密码已更新','Password updated','密碼已更新') : l('请查收重置邮件。','Check your inbox.','請查收重設郵件。'));
        close(); return;
      }
      if (signup) {
        const result = await api<{verificationRequired:boolean}>('/auth/signup', {email:email.trim(),password,name:name.trim()});
        if (result.verificationRequired) {
          jump('login');
          setSent(true);
          return;
        }
      }
      const {data,error} = await auth.signInWithPassword({email:email.trim(),password});
      if (error) throw error;
      if (!await restoreSession(data.session)) setError(t('auth.fetchUserError'));
    } catch (err) {
      const status = err instanceof CommunityError ? err.status : 0;
      setError(status === 409 ? l('邮箱已注册，请直接登录。','Email already registered. Sign in instead.','信箱已註冊，請直接登入。')
        : status === 429 ? l('操作过于频繁，请稍后再试。','Too many attempts. Try again shortly.','請稍後再試。')
        : signup ? t('auth.signupError') : l('请检查邮箱、密码和网络连接。','Check your email, password and connection.','請檢查信箱、密碼和網路連線。'));
    } finally { setPending(false); }
  }

  return <Sheet title={title} onClose={close} className="auth-sheet">
    {step === 'welcome' ? <>
      <div className="auth-cover"><Wordmark/></div>
      <div className="stack">
        <button className="btn solid" onClick={() => jump('login')}><LogIn size={17}/>{t('auth.login')}</button>
        <button className="btn soft" onClick={() => jump('signup')}><Mail size={16}/>{t('auth.signup')}</button>
        {sample && <button className="text-link" disabled={pending} onClick={() => submit()}>{l('使用体验账号','Try a sample account','使用體驗帳號')}</button>}
      </div>
    </> : <form className="stack" onSubmit={submit}>
      {sent && step === 'login' && <p role="status">{l('请先点击邮件中的确认链接，再登录。','Confirm your email before signing in.','請先點擊信件中的確認連結，再登入。')}</p>}
      {signup && <label>{t('auth.name')}<input className="field" required value={name} onChange={e => setName(e.target.value)}
        maxLength={24} autoComplete="nickname" placeholder={t('auth.namePlaceholder')}/></label>}
      {!reset && <label>{t('auth.email')}<input id="login-email" className="field" type="email" required value={email}
        placeholder="name@example.com" autoComplete="email" onChange={e => setEmail(e.target.value)}/></label>}
      {!forgot && <label>{t('auth.password')}<input className="field" id="login-password" type="password" required minLength={signup || reset || standalone ? 8 : 6}
        maxLength={128} value={password} autoComplete={signup || reset ? 'new-password' : 'current-password'}
        onChange={e => setPassword(e.target.value)} placeholder={signup || reset ? l('至少 8 个字符','At least 8 characters','至少 8 個字元') : t('auth.passwordPlaceholder')}/></label>}
      <button className="btn solid" disabled={pending || (signup && !name.trim())}>{pending && <Spinner/>}{title}</button>
      {standalone && signup && <small>{l('本机账号，邮箱仅作登录名。','Local account. Email is your sign-in name.','本機帳號，信箱僅作登入名稱。')}</small>}
      {!reset && <div className="between"><button type="button" className="text-link" onClick={() => jump('welcome')}><ArrowLeft size={14}/>{t('common.back')}</button>
        {!standalone && step === 'login' && <button type="button" className="text-link" onClick={() => jump('forgot')}>{l('忘记密码？','Forgot password?','忘記密碼？')}</button>}
        <button type="button" className="text-link" onClick={() => jump(signup || forgot ? 'login' : 'signup')}>{signup || forgot ? t('auth.login') : t('auth.signup')}</button>
      </div>}
    </form>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </Sheet>;
}
