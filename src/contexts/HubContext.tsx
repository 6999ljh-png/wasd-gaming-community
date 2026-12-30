import type {NewsLayout} from '../hooks/useCommunityStats';
import type {RallyCard} from '../utils/rally';
import { setInviteMode, storedTicket } from '../utils/duoPrefs';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { communityApi } from '../utils/communityApi';
import { useUser, type UserData } from './UserContext';
import { useLanguage } from './LanguageContext';
import { takeReturn } from '../utils/signIn';
import {useFeedInterests} from '../hooks/useFeedInterests';
import { games } from '../utils/games';

export type Page = 'home'|'lobby'|'squads'|'forum'|'post'|'game'|'games'|'player'|'personal'|'growth'|'friends'|'leaderboard'|'events'|'bookmarks'|'tag'|'library'|'security'|'privacy'|'admin';
export type Modal = 'auth'|'signup'|'search'|'submit'|'edit'|'event'|'share'|'notifications'|'stories'|'match'|'invite'|'party'|'add'|null;
export type Player = Omit<UserData,'email'|'accessToken'> & { score: number };
export type Author = Pick<Player,'id'|'name'|'avatar'|'level'>;
export type Post = {
  id: string; title: string; content: string; userId: string; author: Author | null; type: string;
  visibility?:Exclude<import('../hooks/useFriendStories').Visibility,'public'>;expires?:number;audience?:string[];
  gameName: string; likes: number; dislikes: number; likedBy: string[]; dislikedBy: string[]; views: number;
  canFollow?:boolean;preview?:{name:string;text:string;picture:number}[];
  reason?:string;poll?:import('../utils/poll').PollSummary;pinnedUntil?:number;featured?:boolean;profilePinned?:boolean;
  planned?:boolean;rally?:RallyCard;autoTitle?:boolean;mention?:{id:string;name:string};
  recruitment?:{members:number;capacity:number}; images: string[]; videoUrl?: string; tags: string[]; createdAt: string; editedAt?:string; comments: number; art?: number;
};
export type PostPage = { posts:Post[]; next:string|null; asOf?:number };
export type Activity = {
  id: string; title: string; description: string; game: string; creatorId: string; creator?: Author;
  type: string; startDate: string; endDate?: string; participants: string[]; status: string; maxParticipants: number;
};
export type LibraryItem = { gameId: string; gameName: string; status: string; playTime: number };
export type Notice = {
  id: string; actorId: string; actorName: string; actorAvatar: string; targetId: string; commentId?:string;
  type: string; content?: string; timestamp: string; read: boolean;
};

function route() {
  const [,section,key,anchor,topic] = window.location.hash.split('/');
  const newsLink=section==='forum'&&key==='news'&&games.some(g=>g.id===anchor)&&/^[a-f0-9]{64}$/.test(topic)?
    {game:anchor,topic}:undefined;
  let id = '';
  try { id = decodeURIComponent(key || ''); } catch { /* Bad incoming link. */ }
  const commentId=anchor&&/^comment%3A[0-9a-f-]{36}$/i.test(anchor)?decodeURIComponent(anchor):'';
  return { page:(section || 'home') as Page, id:newsLink?'':id,commentId,newsLink };
}
const Context = createContext<ReturnType<typeof useHubState> | null>(null);

function useHubState() {
  const { currentUser, setCurrentUser } = useUser();
  const { l, language } = useLanguage();
  const [authResult,setAuthResult]=useState(takeReturn);
  const [path, setPath] = useState(route);
  const [modal,setModal] = useState<Modal>(null);
  const [posts,setPosts] = useState<Post[]>([]);
  const [front,setFront] = useState<PostPage|null>(null);
  const [players,setPlayers] = useState<Player[]>([]);
  const [events,setEvents] = useState<Activity[]>([]);
  const [bookmarks,setBookmarks] = useState<string[]>([]);
  const [library,setLibrary] = useState<LibraryItem[]>([]);
  const [notes,setNotes] = useState<Notice[]>([]);
  const [loading,setLoading] = useState(true);
  const [failed,setFailed] = useState(false);
  const [toast, notify] = useState('');
  const [preferred,setPreferred] = useState('');
  const [newsOrigin,setNewsOrigin]=useState<NewsLayout>();
  const [busy,setBusy] = useState<string[]>([]);
  const busyRef = useRef(new Set<string>());
  const afterLogin = useRef<(() => void) | null>(null);
  const generation = useRef(0);
  const token = currentUser?.accessToken || '';
  const userId = currentUser?.id;

  const api = useCallback(<T,>(path: string, body?: object, method?: string) =>
    communityApi<T>(token, path, body, method), [token]);

  const interests=useFeedInterests(userId,api);
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    const current = () => ticket === generation.current;
    const fetchPublic = [
      api<PostPage>('/posts').then(data => {
        if (!current()) return;
        setFront(data);
        const focus=route();
        setPosts(old=>{
          const keep=focus.page==='post'&&!data.posts.some(p=>p.id===focus.id);
          return keep?[...data.posts,...old.filter(p=>p.id===focus.id)]:data.posts;
        });
      }),
      api<{leaderboard:Player[]}>('/leaderboard').then(data => { if (current()) setPlayers(data.leaderboard); }),
      api<{events:Activity[]}>('/events').then(data => { if (current()) setEvents(data.events); }),
    ];
    if (userId) {
      fetchPublic.push(
        api<{bookmarks:Post[]}>('/bookmarks').then(data => { if (current()) setBookmarks(data.bookmarks.map(p => p.id)); }),
        api<{games:LibraryItem[]}>('/users/' + userId + '/games').then(data => { if (current()) setLibrary(data.games); }),
        api<{notifications:Notice[]}>('/notifications').then(data => { if (current()) setNotes(data.notifications); }),
      );
    }
    const results = await Promise.allSettled(fetchPublic);
    if (current()) {
      setFailed(results.some(item => item.status === 'rejected'));
      setLoading(false);
    }
  }, [api,userId]);

  useEffect(() => {
    setBookmarks([]); setLibrary([]); setNotes([]);setPosts([]);setFront(null);
    void refresh();
    const reload = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(reload, 60_000);
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      generation.current++;
      clearInterval(timer);
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [refresh]);

  useLayoutEffect(() => {
    if (!loading) window.scrollTo({top:history.state?.scroll || 0,behavior:'instant'});
  },[path,loading]);

  useEffect(() => {
    const prior = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const hash = () => {
      setPath(route());
      setNewsOrigin(undefined);
      setModal(null);
    };
    window.addEventListener('hashchange', hash);
    window.addEventListener('popstate', hash);
    return () => {
      history.scrollRestoration = prior;
      window.removeEventListener('hashchange',hash);
      window.removeEventListener('popstate',hash);
    };
  }, []);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const game = games.find(g => g.id === query.get('game'));
    setModal(null);
    setNewsOrigin(undefined);
    if (!userId) {
      if (game || authResult) setModal('auth');
      return;
    }
    if (authResult==='done') {
      try {localStorage.setItem('wasd-account',userId);} catch {}
    }
    if (authResult) setAuthResult('');
    if (game) history.replaceState(history.state, '', location.pathname + location.hash);
    if (afterLogin.current) {
      const next = afterLogin.current;
      afterLogin.current = null;
      next();
    } else if (['security','privacy','admin'].includes(path.page)) return;
    else if (storedTicket(userId)) {
      // The match page restores inline. Preserve the existing dialog on deep links.
      if(path.page!=='home')setModal('match');
    }
    else if (game) {
      setPreferred(game.id);
      setInviteMode(userId, query.get('mode'));
      setModal('match');
    }
  }, [userId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => notify(''), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  function go(page: Page, id = '',commentId='') {
    setModal(null);
    setNewsOrigin(undefined);
    if(page==='player')id=byId.get(id)?.wasdNumber||id;
    const next = '#/' + page + (id ? '/' + encodeURIComponent(id) : '') + (page==='post'&&commentId?'/'+encodeURIComponent(commentId):'');
    if (window.location.hash !== next) {
      history.replaceState({...history.state,scroll:window.scrollY},'');
      history.pushState({wasd:true},'',next);
    } else {
      history.replaceState({...history.state,scroll:0},'');
    }
    setPath(route());
  }
  // A notification is a one-time entry. Back / reload should not replay it.
  function consumeEntry() {
    history.replaceState(history.state,'','#/'+path.page);
    setPath(route());
  }
  // Preserve only a public topic link across password and provider login.
  // The user still chooses whether to vote or submit a reply on return.
  function signInToNews(game:string,topic:string) {
    history.replaceState({...history.state,scroll:window.scrollY},'','#/forum/news/'+game+'/'+topic);
    setPath(route());
    open('auth');
  }
  function close() {
    setAuthResult('');
    afterLogin.current = null;
    setNewsOrigin(undefined);
    if (location.search) history.replaceState(history.state, '', location.pathname + location.hash);
    setModal(null);
  }
  function member(action: () => void) {
    if (userId) { action(); return; }
    afterLogin.current = action;
    setModal('auth');
  }
  function open(which: Modal, game = '', layout?:NewsLayout) {
    if (!which) return close();
    const show = () => { setPreferred(game); setNewsOrigin(layout); setModal(which); };
    if (['search','auth','signup'].includes(which)) show();
    else member(show);
  }
  const errorText = l('暂时无法完成操作，请重试。','Something went wrong. Please try again.','暫時無法完成操作，請重試。');
  async function run(key: string, action: () => Promise<void>) {
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    setBusy([...busyRef.current]);
    try { await action(); }
    catch { notify(errorText); }
    finally {
      busyRef.current.delete(key);
      setBusy([...busyRef.current]);
    }
  }

  function vote(post: Post, kind: 'like'|'dislike' = 'like', onLike?:()=>void,
    onResult?:(result:{likes:number;isLiked:boolean})=>void) {
    if (!userId) return open('auth');
    void run(post.id, async () => {
      const result = await api<{likes:number;dislikes:number;isLiked:boolean;isDisliked:boolean}>(
        '/posts/' + encodeURIComponent(post.id) + '/' + kind, {});
      if(kind==='like'&&result.isLiked)onLike?.();
      onResult?.(result);
      const update = (ids: string[], add: boolean) => [...(ids || []).filter(id => id !== userId), ...(add && userId ? [userId] : [])];
      setPosts(all => (all.some(p=>p.id===post.id)?all:[...all,post]).map(p => p.id !== post.id ? p : {
        ...p, likes:result.likes, dislikes:result.dislikes,
        likedBy:update(p.likedBy, result.isLiked), dislikedBy:update(p.dislikedBy, result.isDisliked),
      }));
    });
  }
  function bookmark(post: Post,onSave?:()=>void) {
    if (!userId) return open('auth');
    void run('save-' + post.id, async () => {
      const {isBookmarked} = await api<{isBookmarked:boolean}>('/bookmarks/' + encodeURIComponent(post.id), {});
      if(isBookmarked)onSave?.();
      setBookmarks(old => [ ...(isBookmarked ? [post.id] : []), ...old.filter(id => id !== post.id) ]);
      notify(isBookmarked ? l('已加入收藏','Saved','已加入收藏') : l('已取消收藏','Removed from saved','已取消收藏'));
    });
  }
  function setGame(gameId:string, gameName:string, status?:string, playTime?:number) {
    if (!userId) return open('auth');
    void run('game-' + gameId, async () => {
      const saved = library.some(item => item.gameId === gameId);
      const url = '/users/' + userId + '/games' + (saved ? '/' + encodeURIComponent(gameId) : '');
      if (saved && !status) await api(url, undefined, 'DELETE');
      else await api(url,{gameId,gameName,status:status || 'playing',playTime}, saved ? 'PUT' : 'POST');
      await refresh();
      notify(saved && !status ? l('已移出游戏库','Removed from library','已移出遊戲庫') : l('游戏库已更新','Library updated','遊戲庫已更新'));
    });
  }
  const byId = useMemo(() => new Map(players.map(p => [p.id,p])),[players]);
  return { ...path, interests, authResult, modal, open, close, go, consumeEntry, signInToNews, notify, toast, api, member, busy, run, errorText, preferred, newsOrigin,
    loading, failed, refresh, front, posts, setPosts, players, byId, events, bookmarks, bookmark, vote, setGame,
    library, notes, setNotes, user:currentUser, setCurrentUser, language, l };
}

export function HubProvider({ children }: { children: ReactNode }) {
  const value = useHubState();
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useHub() {
  const value = useContext(Context);
  if (!value) throw new Error('HubProvider missing');
  return value;
}
