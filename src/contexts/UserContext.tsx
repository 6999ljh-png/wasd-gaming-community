import { createContext, useCallback, useContext, useRef, useState, ReactNode, useEffect, type Dispatch, type SetStateAction } from 'react';
import { useLanguage } from './LanguageContext';
import { communityApi } from '../utils/communityApi';

export interface UserData {
  id: string;
  name: string;
  avatar: string;
  bio?: string;
  level: number;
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
}

interface Session {
  id:string|null;
  site?:boolean;
}
interface UserContextType {
  currentUser: UserData | null;
  setCurrentUser: Dispatch<SetStateAction<UserData|null>>;
  siteAvailable: boolean;
  login: (action:'signup'|'login'|'claim',data:object)=>Promise<void>;
  logout: ()=>Promise<void>;
  removeAccount:(password:string)=>Promise<void>;
}

const UserContext=createContext<UserContextType|undefined>(undefined);

export function UserProvider({children}:{children:ReactNode}) {
  const [currentUser,setCurrentUser]=useState<UserData|null>(null);
  const [siteAvailable,setSiteAvailable]=useState(false);
  const [checking,setChecking]=useState(true);
  const [failed,setFailed]=useState(false);
  const serial=useRef(0);
  const { t,l }=useLanguage();
  const restore=useCallback(async(data?:Session)=>{
    const request=++serial.current;
    const session=data??await communityApi<Session>('','/session');
    if (request!==serial.current) return;
    setSiteAvailable(!!session.site);
    if(!session.id) {setCurrentUser(null);return;}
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
  async function login(action:'signup'|'login'|'claim',data:object) {
    const session=await communityApi<Session>('','/session/'+action,data);
    await restore(session);
    try { localStorage.setItem('wasd-account',session.id||''); } catch {}
  }
  function drop(site?:boolean) {
    ++serial.current;
    if(currentUser) {
      sessionStorage.removeItem('wasd-duo:'+currentUser.id);
      sessionStorage.removeItem('wasd-draft-'+currentUser.id);
    }
    setCurrentUser(null);
    setSiteAvailable(false);
    try { localStorage.setItem('wasd-account',''); } catch {}
    if(site) location.assign('/signout-with-chatgpt?return_to=%2F');
  }
  async function logout() {
    const reply=await communityApi<{site:boolean}>('','/session/logout',{});
    drop(reply.site);
  }
  async function removeAccount(password:string) {
    if(!currentUser) return;
    const reply=await communityApi<{site:boolean}>('','/account',{confirm:currentUser.id,password},'DELETE');
    drop(reply.site);
  }
  if(checking) return <main className="wrap site-main loading" aria-busy="true">{t('common.loading')}</main>;
  return <UserContext.Provider value={{currentUser,setCurrentUser,siteAvailable,login,logout,removeAccount}}>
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
