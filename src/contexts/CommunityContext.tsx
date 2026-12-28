import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { communityApi, CommunityError } from '../utils/communityApi';
import { useUser } from './UserContext';
import { useHub } from './HubContext';

export interface Friend {
  id: string;
  name: string;
  avatar: string;
  level: number;
  posts: number;
  status: 'online' | 'offline' | 'playing';
  currentGame?: string;
  lastSeen?: string;
}

export interface FriendRequest {
  id:string;userId:string;name:string;avatar:string;incoming:boolean;createdAt:string;
}
export type Blocked=Pick<Friend,'id'|'name'|'avatar'>;
export type Prefs={presence:boolean;allowRequests:boolean};
type Social=Prefs&{requests:FriendRequest[];blocked:Blocked[]};
interface Community {
  social:Social;
  answer:(id:string,action:'accept'|'decline'|'cancel')=>Promise<void>;
  block:(peer:string,blocking:boolean)=>Promise<void>;
  privacy:(next:Prefs)=>Promise<void>;
  friends: Friend[];
  loading: boolean;
  loadFailed: boolean;
  refresh: () => Promise<void>;
  add: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  unread: Record<string, number>;
  openChat: (id: string | null) => void;
  chatWith?: Friend;
  markRead: (id: string) => void;
  matchVersion: number;
  messageVersion: number;
  connected: boolean;
}

const CommunityContext = createContext<Community | null>(null);

export function useCommunity() {
  const context = useContext(CommunityContext);
  if (!context) throw new Error('CommunityProvider missing');
  return context;
}

export function CommunityProvider({ children }: { children: ReactNode }) {
  const { currentUser } = useUser();
  // A different account must never inherit a conversation, badges or friends.
  return <AccountCommunity key={currentUser?.id} userId={currentUser?.id} token={currentUser?.accessToken}>
    {children}
  </AccountCommunity>;
}

function AccountCommunity({ userId, token, children }: { userId?: string; token?: string; children: ReactNode }) {
  const { refresh: refreshHub, setCurrentUser } = useHub();
  const [social,setSocial]=useState<Social>({requests:[],blocked:[],presence:true,allowRequests:true});
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loading, setLoading] = useState(Boolean(token));
  const [loadFailed, setLoadFailed] = useState(false);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [chatId, openChat] = useState<string | null>(null);
  const [matchVersion, setMatchVersion] = useState(0);
  const [messageVersion, setMessageVersion] = useState(0);
  const connected = false;
  const friendsRequest = useRef(0);
  const inboxRequest = useRef(0);
  const readDuringRefresh = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    if (!token) return;
    const request = ++friendsRequest.current;
    try {
      const data = await communityApi<Social&{ friends: Friend[] }>(token, '/friends');
      if (request !== friendsRequest.current) return;
      setFriends(data.friends);
      setSocial({requests:data.requests||[],blocked:data.blocked||[],presence:data.presence??true,allowRequests:data.allowRequests??true});
      setLoadFailed(false);
      openChat(id => data.friends.some(f => f.id === id) ? id : null);
    } catch {
      if (request === friendsRequest.current) setLoadFailed(true);
    } finally {
      if (request === friendsRequest.current) setLoading(false);
    }
  }, [token]);

  const refreshInbox = useCallback(async () => {
    if (!token) return;
    const request = ++inboxRequest.current;
    readDuringRefresh.current.clear();
    try {
      const data = await communityApi<{ conversations: { userId: string; unreadCount: number }[] }>(
        token, '/messages/conversations',
      );
      if (request === inboxRequest.current) {
        setUnread(Object.fromEntries(data.conversations.map(c => [
          c.userId, readDuringRefresh.current.has(c.userId) ? 0 : c.unreadCount,
        ])));
      }
    } catch {
      // Keep the previous counts until the next signal or reconnect.
    }
  }, [token]);

  const markRead = useCallback((id: string) => {
    // The pending response may still contain a badge for this chat. Apply its
    // other conversations even when the active conversation has just been read.
    readDuringRefresh.current.add(id);
    setUnread(prev => prev[id] ? { ...prev, [id]: 0 } : prev);
  }, []);

  useEffect(() => {
    if (!token || !userId) return;
    let active = true;
    const heartbeat = () => {
      if (!document.hidden) void communityApi(token, '/users/status', {}).catch(() => {});
    };
    const sync = () => {
      if (document.hidden) return;
      void refresh();
      void refreshInbox();
    };
    heartbeat();
    sync();
    const presenceTimer = setInterval(heartbeat, 60_000);
    const refreshTimer = setInterval(sync, 20_000);
    document.addEventListener('visibilitychange', sync);
    let communityTimer: ReturnType<typeof setTimeout> | undefined;
    const signal = (type: string) => {
      if (!active) return;
      if (type === 'match') setMatchVersion(n => n + 1);
      if (type === 'friends') void refresh();
      if (type === 'community' && !communityTimer) {
        communityTimer = setTimeout(() => {
          communityTimer = undefined;
          void refreshHub();
        },160);
      }
      if (type === 'message') {
        setMessageVersion(n => n + 1);
        void refreshInbox();
      }
    };
    // Matching and open conversations already refresh every 2–3 seconds.
    // Only fetch other screens on changes, pausing the idle check for hidden tabs.
    type Update = {mutedUntil:number;friends:number;requests:number;latest:number|null;unread:number;notice:number|null;post:number|null};
    let prior:Update|undefined;
    let waiting=false;
    const check=async()=>{
      if(document.hidden || waiting || !active) return;
      waiting=true;
      try {
        const next=await communityApi<Update>(token,'/updates');
        if(!active)return;
        if(prior?.mutedUntil!==next.mutedUntil) {
          setCurrentUser(prev=>prev?.id===userId&&prev.mutedUntil!==next.mutedUntil?{...prev,mutedUntil:next.mutedUntil}:prev);
        }
        if(prior) {
          if(prior.friends!==next.friends||prior.requests!==next.requests) signal('friends');
          if(prior.latest!==next.latest || prior.unread!==next.unread) signal('message');
          if(prior.notice!==next.notice || prior.post!==next.post) signal('community');
        }
        prior=next;
      } catch { /* The next refresh retries transient errors. */ }
      finally {waiting=false;}
    };
    void check();
    const updates=setInterval(check,6500);
    document.addEventListener('visibilitychange',check);
    return () => {
      active = false;
      clearInterval(presenceTimer);
      clearInterval(refreshTimer);
      clearTimeout(communityTimer);
      document.removeEventListener('visibilitychange', sync);
      clearInterval(updates);
      document.removeEventListener('visibilitychange',check);
    };
  }, [userId, token, refresh, refreshInbox, refreshHub, setCurrentUser]);

  const add = async (id: string) => {
    if (!token) throw new CommunityError(401);
    const friendId = id.trim().toLowerCase();
    if (!friendId || friendId === userId) throw new CommunityError(400);
    await communityApi(token, '/friends/add', { friendId });
    await refresh();
  };

  const remove = async (id: string) => {
    if (!token) throw new CommunityError(401);
    await communityApi(token, '/friends/' + encodeURIComponent(id), undefined, 'DELETE');
    await refresh();
  };

  const answer:Community['answer']=async(id,action)=>{
    if(!token)throw new CommunityError(401);
    try {await communityApi(token,'/friends/requests/'+id,{action});}
    finally {await Promise.all([refresh(),refreshInbox()]);}
  };
  const block:Community['block']=async(peer,blocking)=>{
    if(!token)throw new CommunityError(401);
    if(blocking)await communityApi(token,'/blocks',{peer});
    else await communityApi(token,'/blocks/'+peer,undefined,'DELETE');
    setMatchVersion(n=>n+1);
    await Promise.all([refresh(),refreshInbox(),refreshHub()]);
  };
  const privacy:Community['privacy']=async next=>{
    if(!token)throw new CommunityError(401);
    await communityApi(token,'/privacy',next,'PUT');
    await refresh();
  };
  return <CommunityContext.Provider value={{
    social,answer,block,privacy,
    friends, loading, loadFailed, refresh, add, remove, unread, openChat, markRead,
    chatWith: friends.find(f => f.id === chatId), matchVersion, messageVersion, connected,
  }}>{children}</CommunityContext.Provider>;
}
