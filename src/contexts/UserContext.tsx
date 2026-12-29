import { createContext, useCallback, useContext, useRef, useState, ReactNode, useEffect, type Dispatch, type SetStateAction } from 'react';
import { useLanguage } from './LanguageContext';
import { communityApi } from '../utils/communityApi';

export interface UserData {
  id: string;
  name: string;
  avatar: string;
  bio?: string;
  level: number;
  title?:string;
  experience: number;
  stats: {
    gamesCount: number;
    postsCount: number;
    commentsCount: number;
    likesReceived: number;
  };
  streak?: number;  // Positive for win streak, negative for loss streak
  gamePreferences?: string[];  // Array of preference IDs
  accessToken?: string;
  canModerate?: boolean;
  hasPassword?: boolean;
  mutedUntil?: number;
  security?: number;
}

interface Session {
  id:string|null;
  next?:'second';
}
interface UserContextType {
  currentUser: UserData | null;
  setCurrentUser: Dispatch<SetStateAction<UserData|null>>;
  login: (action:'signup'|'login'|'finish'|'reset'|'passkey'|'second',data:object)=>Promise<'second'|void>;
  logout: ()=>Promise<void>;
  removeAccount:(password:string)=>Promise<void>;
}

// Only clear drafts for the session being closed. The same tab may have
// returned from an identity provider with another account signed in.
function clearTabData(uid:string){
  try{
    sessionStorage.removeItem('wasd-duo:'+uid);
    const key='wasd-draft-'+uid;
    sessionStorage.removeItem(key);
    for(const name of Object.keys(sessionStorage)){
      if(name.startsWith(key+'/squad/')||name.startsWith(key+'/search/')||name===key+'/moment')sessionStorage.removeItem(name);
    }
  }catch{ /* Storage may be disabled. */ }
}

const UserContext=createContext<UserContextType|undefined>(undefined);

export function UserProvider({children}:{children:ReactNode}) {
  const [currentUser,setCurrentUser]=useState<UserData|null>(null);
  const [checking,setChecking]=useState(true);
  const [failed,setFailed]=useState(false);
  const serial=useRef(0),tabOwner=useRef('');
  const { t,l }=useLanguage();
  const restore=useCallback(async(data?:Session)=>{
    const request=++serial.current;
    const session=data??await communityApi<Session>('','/session');
    if (request!==serial.current) return;
    if(tabOwner.current&&session.id!==tabOwner.current)clearTabData(tabOwner.current);
    tabOwner.current=session.id||'';
    if(!session.id) {setCurrentUser(null);setFailed(false);return;}
    const profile=await communityApi<{user:UserData}>('','/auth/user');
    if (request!==serial.current) return;
    if(session.id!==profile.user.id) throw Error('Login changed');
    setCurrentUser({...profile.user,accessToken:'session'});
    setFailed(false);
  },[]);
  useEffect(()=>{
    function recheck() {
      setCurrentUser(null);
      void restore().catch(()=>setFailed(true));
    }
    const storage=(e:StorageEvent)=>{if(e.key==='wasd-account') recheck();};
    window.addEventListener('storage',storage);
    window.addEventListener('wasd-expired',recheck);
    void restore().catch(()=>setFailed(true)).finally(()=>setChecking(false));
    return ()=>{
      ++serial.current;
      window.removeEventListener('storage',storage);
      window.removeEventListener('wasd-expired',recheck);
    };
  },[restore]);
  async function login(action:'signup'|'login'|'finish'|'reset'|'passkey'|'second',data:object) {
    const session=await communityApi<Session>('','/session/'+action,data);
    if(session.next==='second')return session.next;
    await restore(session);
    try { localStorage.setItem('wasd-account',session.id||''); } catch {}
  }
  useEffect(()=>{
    if(!currentUser) return;
    const check=()=>{
      if(document.hidden) return;
      void communityApi<Session>('','/session').then(data=>{
        if(data.id!==currentUser.id) window.dispatchEvent(new Event('wasd-expired'));
      }).catch(()=>{ /* Keep the current view while offline. */ });
    };
    document.addEventListener('visibilitychange',check);
    return ()=>document.removeEventListener('visibilitychange',check);
  },[currentUser?.id]);
  function drop() {
    ++serial.current;
    if(currentUser)clearTabData(currentUser.id);
    tabOwner.current='';
    setCurrentUser(null);
    try { localStorage.setItem('wasd-account',''); } catch {}
  }
  async function logout() {
    await communityApi('','/session/logout',{});
    drop();
  }
  async function removeAccount(password:string) {
    if(!currentUser) return;
    await communityApi('','/account',{confirm:currentUser.id,password},'DELETE');
    drop();
  }
  if(checking) return <main className="wrap site-main loading" aria-busy="true">{t('common.loading')}</main>;
  return <UserContext.Provider value={{currentUser,setCurrentUser,login,logout,removeAccount}}>
    {failed && <div className="load-error" role="alert">
      {l('暂时无法检查登录状态。','Could not check your session.','暫時無法確認登入狀態。')}
      <button className="text-link" onClick={()=>location.reload()}>{l('重新连接','Reconnect','重新連線')}</button>
    </div>}
    {children}
  </UserContext.Provider>;
}

export function useUser() {
  const context=useContext(UserContext);
  if (!context) throw Error('UserProvider missing');
  return context;
}
