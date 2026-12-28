import { communityApi } from './communityApi';

export type Provider = 'email'|'steam';
export type Pending = {
  provider: Provider;
  label: string;
  purpose: 'finish'|'link'|'reset';
  expires: number;
};
type Localize=(cn:string,en:string,tw?:string)=>string;
const returnKey='wasd-auth-back';

// Only navigation hints go into tab storage. The code exchange, browser proof
// and one-time recovery grant all stay outside JavaScript.
export async function startVerification(provider:Provider,purpose:'login'|'link'|'reset',remember=true) {
  const {url}=await communityApi<{url:string}>('','/auth/start',{provider,purpose,remember});
  const target=new URL(url);
  if(target.protocol!=='https:' || (provider==='steam'?target.hostname!=='steamcommunity.com':
    !target.hostname.endsWith('.cloudflareaccess.com'))) throw Error('Unexpected sign-in provider');
  const back=new URL('/',location.origin);
  back.hash=location.hash;
  const query=new URLSearchParams(location.search);
  for(const key of ['game','mode']) {
    const value=query.get(key);
    if(value) back.searchParams.set(key,value);
  }
  try {sessionStorage.setItem(returnKey,back.href);} catch {}
  location.assign(target.href);
}

export function takeReturn() {
  const query=new URLSearchParams(location.search);
  const result=query.get('auth')||'';
  if(!result) return '';
  const dest=new URL('/',location.origin);
  try {
    const saved=sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    if(saved) {
      const previous=new URL(saved);
      if(previous.origin===dest.origin) {
        if(previous.hash.startsWith('#/')) dest.hash=previous.hash;
        for(const key of ['game','mode']) {
          const value=previous.searchParams.get(key);
          if(value) dest.searchParams.set(key,value);
        }
      }
    }
  } catch {}
  if(location.hash==='#/security') dest.hash='#/security';
  history.replaceState(history.state,'',dest);
  return result;
}
export function returnMessage(result:string,l:Localize) {
  switch(result) {
    case 'cancelled': return l('已取消验证。','Verification cancelled.','已取消驗證。');
    case 'expired': return l('验证已过期，请在原浏览器中重试。','Verification expired. Try again in the same browser.','驗證已過期，請在原瀏覽器中重試。');
    case 'failed': return l('验证未完成，请重试或使用账号密码登录。','Verification failed. Retry or use your password.','驗證未完成，請重試或使用帳號密碼登入。');
    case 'unbound': return l('这个邮箱或 Steam 尚未绑定 WASD。请换用已绑定的方式。','No account is linked to this identity. Use a linked email or Steam account.','這個信箱或 Steam 尚未綁定 WASD。請改用已綁定的方式。');
    case 'already': return l('已绑定到当前账号。','Already linked to this account.','已綁定至目前帳號。');
    case 'conflict': return l('该身份已绑定其他账号。','Already linked to another account.','該身分已綁定其他帳號。');
    default: return '';
  }
}
