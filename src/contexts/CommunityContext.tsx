import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { communityApi, CommunityError } from '../utils/communityApi';
import { getSupabaseClient } from '../utils/supabase/client';
import { standalone, apiBase } from '../utils/runtime';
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

interface Community {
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
  const { refresh: refreshHub } = useHub();
  const [friends, setFriends] = useState<Friend[]>([]);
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
      const data = await communityApi<{ friends: Friend[] }>(token, '/friends');
      if (request !== friendsRequest.current) return;
      setFriends(data.friends);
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
    const connection = (online: boolean) => {
      if (!active) return;
      setConnected(online);
      if (online) {
        setMatchVersion(n => n + 1);
        setMessageVersion(n => n + 1);
      }
    };
    let stop: () => void;
    if (standalone) {
      const stream = new EventSource(apiBase + '/signals');
      stream.onmessage = event => signal(event.data);
      stream.onopen = () => connection(true);
      stream.onerror = () => connection(false);
      stop = () => stream.close();
    } else {
      const supabase = getSupabaseClient();
      const channel = supabase.channel('community:' + userId)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'wasd_signals', filter: 'user_id=eq.' + userId,
        }, event => { if ('type' in event.new) signal(event.new.type); })
        .subscribe(status => connection(status === 'SUBSCRIBED'));
      stop = () => { void supabase.removeChannel(channel); };
    }
    return () => {
      active = false;
      clearInterval(presenceTimer);
      clearInterval(refreshTimer);
      clearTimeout(communityTimer);
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [userId, token, refresh, refreshInbox, refreshHub]);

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

  return <CommunityContext.Provider value={{
    friends, loading, loadFailed, refresh, add, remove, unread, openChat, markRead,
    chatWith: friends.find(f => f.id === chatId), matchVersion, messageVersion, connected,
  }}>{children}</CommunityContext.Provider>;
}
