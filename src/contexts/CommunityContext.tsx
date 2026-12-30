import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {useFriendStories,type StoryIndex} from '../hooks/useFriendStories';
import { storedTicket } from '../utils/duoPrefs';
import type { Options } from '../hooks/useDuo';
import { openLive, type Topic } from '../utils/live';
import { communityApi, CommunityError } from '../utils/communityApi';
import { useUser } from './UserContext';
import { useHub } from './HubContext';

export interface Friend {
  id: string;
  wasdNumber: string;
  name: string;
  avatar: string;
  level: number;
  posts: number;
  status: 'online' | 'offline' | 'playing';
  currentGame?: string;
  lastSeen?: string;
}

export interface FriendRequest {
  id:string;userId:string;name:string;avatar:string;wasdNumber:string;incoming:boolean;createdAt:string;
}
export type Blocked=Pick<Friend,'id'|'name'|'avatar'|'wasdNumber'>;
export type Prefs={presence:boolean;allowRequests:boolean;allowInvites:boolean;allowFollows:boolean;rememberTeammates:boolean};
export interface Invitation extends Pick<Options,'game'|'mode'|'mic'|'region'|'rules'> {
  id:string; peer:string; name:string; avatar:string; expires:number; outgoing:boolean;
}
export type Party = {
  now:number;
  current:null|{game:string;mode:Options['mode'];ticketId:string;paired:boolean;privateRoom:boolean;readyUntil:number|null;startedAt?:number;watchUntil?:number;alertAt?:number|null;alertGame?:string|null};
  invitations:Invitation[];
};
export type SquadBrief={id:string;game:string;capacity:number;members:number;last:number|null;version:number;
  canRecruit?:number;recruitment?:string|null};
export type TeamInvitation=Pick<Invitation,'game'|'mode'|'region'|'rules'|'expires'|'name'|'avatar'|'id'>&{capacity:number;requireMic:number};
type Social=Prefs&{requests:FriendRequest[];blocked:Blocked[]};
interface Community {
  social:Social;
  stories:ReturnType<typeof useFriendStories>;
  party:Party;
  squad:SquadBrief|null;
  teamInvites:TeamInvitation[];
  refreshParty:()=>void;
  answer:(id:string,action:'accept'|'decline'|'cancel')=>Promise<void>;
  block:(peer:string,blocking:boolean)=>Promise<void>;
  privacy:(next:Partial<Prefs>)=>Promise<void>;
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
  const [social,setSocial]=useState<Social>({requests:[],blocked:[],presence:true,allowRequests:true,allowInvites:true,allowFollows:true,rememberTeammates:false});
  const [party,setParty]=useState<Party>({now:0,current:null,invitations:[]});
  const [squad,setSquad]=useState<SquadBrief|null>(null);
  const [teamInvites,setTeamInvites]=useState<TeamInvitation[]>([]);
  const checkRef=useRef<()=>void>(()=>{});
  const refreshParty=useCallback(()=>checkRef.current(),[]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const stories=useFriendStories(userId,token,friends);
  const {accept:acceptStories}=stories;
  const [loading, setLoading] = useState(Boolean(token));
  const [loadFailed, setLoadFailed] = useState(false);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [chatId, openChat] = useState<string | null>(null);
  const [matchVersion, setMatchVersion] = useState(0);
  const [messageVersion, setMessageVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const friendsRequest = useRef(0);
  const inboxRequest = useRef(0);
  const readDuringRefresh = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    if (!token) return;
    const request = ++friendsRequest.current;
    try {
      const data = await communityApi<Social&{ friends: Friend[];stories?:StoryIndex }>(token, '/friends');
      if (request !== friendsRequest.current) return;
      setFriends(data.friends);
      acceptStories(data.stories);
      setSocial({requests:data.requests||[],blocked:data.blocked||[],presence:data.presence??true,allowRequests:data.allowRequests??true,allowInvites:data.allowInvites??true,
        allowFollows:data.allowFollows??true,rememberTeammates:data.rememberTeammates===true});
      setLoadFailed(false);
      openChat(id => data.friends.some(f => f.id === id) ? id : null);
    } catch {
      if (request === friendsRequest.current) setLoadFailed(true);
    } finally {
      if (request === friendsRequest.current) setLoading(false);
    }
  }, [token,acceptStories]);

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
    let active = true, live = false, lastUpdate = 0;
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
    const refreshTimer = setInterval(() => {
      // Refresh presence even on a stable connection. Keep the original
      // HTTP refresh for clients without a working live channel.
      if (live) { if (!document.hidden) void refresh(); }
      else sync();
    }, 20_000);
    document.addEventListener('visibilitychange', sync);
    let communityTimer: ReturnType<typeof setTimeout> | undefined;
    let storyTimer: ReturnType<typeof setTimeout> | undefined;
    const signal = (type: Topic) => {
      if (!active) return;
      if (type === 'match') setMatchVersion(n => n + 1);
      if (type === 'stories' && !storyTimer && !document.hidden) {
        storyTimer=setTimeout(()=>{
          storyTimer=undefined;
          void refresh();
        },150);
      }
      if (type === 'friends') {
        void refresh(); void refreshInbox();
        if(storedTicket(userId))setMatchVersion(n=>n+1);
      }
      if (type === 'inbox') void refreshInbox();
      if (type === 'account'||type==='party') void check();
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
    type Update = {squad?:SquadBrief|null;teamInvites?:TeamInvitation[];security?:number;party?:Party;slot?:string;mutedUntil:number;friends:number;requests:number;latest:number|null;unread:number;notice:number|null;post:number|null};
    let prior:Update|undefined;
    let waiting=false,checkAgain=false;
    const check=async()=>{
      if(document.hidden || !active) return;
      if(waiting){checkAgain=true;return;}
      waiting=true;
      try {
        const next=await communityApi<Update>(token,'/updates');
        if(!active)return;
        lastUpdate=Date.now();
        channel.follow(next.slot);
        setSquad(next.squad||null);
        const shift=next.party?lastUpdate-next.party.now:0;
        setTeamInvites((next.teamInvites||[]).map(t=>({...t,expires:t.expires+shift})));
        if(next.party) {
          // Translate server timestamps once, even if a phone clock is off.
          const offset=lastUpdate-next.party.now;
          setParty({...next.party,now:lastUpdate,
            invitations:next.party.invitations.map(i=>({...i,expires:i.expires+offset})),
            current:next.party.current&&{...next.party.current,
              watchUntil:next.party.current.watchUntil?next.party.current.watchUntil+offset:undefined,
              startedAt:next.party.current.startedAt?next.party.current.startedAt+offset:undefined,
              readyUntil:next.party.current.readyUntil?next.party.current.readyUntil+offset:null}});
        }
        if(prior?.security!==next.security){
          setCurrentUser(prev=>prev?.id===userId&&prev.security!==next.security?{...prev,security:next.security}:prev);
        }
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
      finally {
        waiting=false;
        if(checkAgain){checkAgain=false;void check();}
      }
    };
    checkRef.current=check;
    // Merge bursts from a room, multiple tabs and the user's own writes.
    // Never rely on the stream for delivery or keep credentials in JS.
    const pending = new Set<Topic>();
    let flush:number|undefined;
    const channel=openLive(topic=>{
      pending.add(topic);
      if(flush!==undefined) return;
      flush=window.setTimeout(()=>{
        flush=undefined;
        if(pending.has('message')||pending.has('friends'))pending.delete('inbox');
        // A different device may be in the room. Update its return card
        // without fetching room messages or renewing its heartbeat here.
        if(pending.has('friends')||(pending.has('match')&&!storedTicket(userId)))pending.add('party');
        if(pending.has('friends'))pending.delete('stories');
        pending.forEach(signal);
        pending.clear();
      },100);
    },online=>{
      if(!active)return;
      live=online;
      setConnected(online);
      if(online) {
        sync();
        setMatchVersion(n=>n+1);
      }
      if(!document.hidden)void check();
    });
    void check();
    const updates=setInterval(()=>{
      if(!live||prior?.party?.invitations.length||prior?.teamInvites?.length||Date.now()-lastUpdate>=24500)void check();
    },6500);
    document.addEventListener('visibilitychange',check);
    return () => {
      active = false;
      checkRef.current=()=>{};
      channel.close();
      window.clearTimeout(flush);
      clearInterval(presenceTimer);
      clearInterval(refreshTimer);
      clearTimeout(communityTimer);
      clearTimeout(storyTimer);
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
    refreshParty();
    setMatchVersion(n=>n+1);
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
    refreshParty();
    await Promise.all([refresh(),refreshInbox(),refreshHub()]);
  };
  const privacy:Community['privacy']=async next=>{
    if(!token)throw new CommunityError(401);
    await communityApi(token,'/privacy',next,'PUT');
    if(next.rememberTeammates!==undefined)setMatchVersion(n=>n+1);
    refreshParty();
    await refresh();
  };
  return <CommunityContext.Provider value={{
    social,stories,answer,block,privacy,party,refreshParty,squad,teamInvites,
    friends, loading, loadFailed, refresh, add, remove, unread, openChat, markRead,
    chatWith: friends.find(f => f.id === chatId), matchVersion, messageVersion, connected,
  }}>{children}</CommunityContext.Provider>;
}
