import { Component,lazy,Suspense,useEffect,useLayoutEffect,useRef,type ReactNode,type RefObject } from 'react';
import { BellOff, RefreshCw } from 'lucide-react';
import { ThemeProvider } from './contexts/ThemeContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { UserProvider } from './contexts/UserContext';
import { DuoProvider, useTeam } from './contexts/DuoContext';
import { InviteDialog, PartyInbox, PartyDock } from './components/Party';
import { CommunityProvider } from './contexts/CommunityContext';
import { HubProvider, useHub } from './contexts/HubContext';
import { useStoryEntry } from './hooks/useStoryEntry';
import { registerServiceWorker } from './utils/registerServiceWorker';
import { gameFor, gameTitle } from './utils/games';
import { Navigation } from './components/Navigation';
import { HomePage } from './components/HomePage';
import { GamePage, GamesPage, LibraryPage } from './components/GamePages';
import { EventsPage, EventDialog } from './components/EventsPage';
import { SearchDialog, NotificationsDialog } from './components/Discover';
import { ShareProfileDialog } from './components/ShareProfileDialog';
import { EditProfileDialog } from './components/EditProfileDialog';
import { FriendChatDialog } from './components/FriendChatDialog';
import { AddFriendDialog } from './components/AddFriendDialog';
import { SquadPage,SquadDock } from './components/Squads';
import { RandomMatchDialog } from './components/RandomMatchDialog';
import { SecurityReminder } from './components/AccountGuard';
import { AuthDialog } from './components/AuthDialog';
import { Blank,Sheet,Spinner } from './components/Surface';
import './styles/forum.css';
import './styles/studio.css';
import './styles/community.css';
import './styles/hub.css';
import './styles/sections.css';
import './styles/sheets.css';
import './styles/account.css';
import './styles/safety.css';
import './styles/squads.css';
import './styles/social.css';
import './styles/growth.css';
import './styles/match-home.css';
import './styles/open-match.css';
import './styles/stream.css';
import './styles/friend-stories.css';
import './styles/contrast.css';
import './styles/accessibility.css';
import './styles/safe-areas.css';
import './styles/glass.css';
import './styles/reading.css';
import './styles/appearance.css';

const FriendStoryViewer=lazy(()=>import('./components/FriendStoryViewer'));
const ForumPage=lazy(()=>import('./components/ForumPage').then(m=>({default:m.ForumPage})));
const CreatePostDialog=lazy(()=>import('./components/CreatePostDialog').then(m=>({default:m.CreatePostDialog})));
const GrowthPage=lazy(()=>import('./components/GrowthPage').then(m=>({default:m.GrowthPage})));
const ModerationPage=lazy(()=>import('./components/ModerationPage').then(m=>({default:m.ModerationPage})));
const PrivacyPage=lazy(()=>import('./components/PrivacyPage').then(m=>({default:m.PrivacyPage})));
const SecurityPage=lazy(()=>import('./components/SecurityPage').then(m=>({default:m.SecurityPage})));
const DuoBoard=lazy(()=>import('./components/DuoBoard').then(m=>({default:m.DuoBoard})));
const PersonalPage=lazy(()=>import('./components/PersonalPage').then(m=>({default:m.PersonalPage})));
const LeaderboardPage=lazy(()=>import('./components/LeaderboardPage').then(m=>({default:m.LeaderboardPage})));
const PostDetail=lazy(()=>import('./components/PostDetail').then(m=>({default:m.PostDetail})));
const FriendsPage=lazy(()=>import('./components/FriendsPage').then(m=>({default:m.FriendsPage})));

// An older tab can request a route chunk from the preceding release. Keep
// navigation and the active match dock available while offering a reload.
class RouteBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?this.props.fallback:this.props.children;}
}

function Content({main}:{main:RefObject<HTMLElement>}) {
  const { page, id, user, open, l } = useHub();
  // Run after the destination leaves Suspense. Never transform the containing
  // block of fixed overlays, delay a click, or replay for a data refresh.
  useLayoutEffect(()=>{
    if (!main.current?.animate || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
    const entry=main.current.animate([{opacity:.68},{opacity:1}],{duration:160,easing:'ease-out'});
    return ()=>entry.cancel();
  },[main,page]);
  if ((page==='forum'&&id==='unread'||['personal','growth','security','privacy','admin','friends','library','bookmarks'].includes(page)) && !user) {
    return <Blank action={<button className="btn solid" onClick={() => open('auth')}>{l('登录 / 注册','Sign in / join','登入 / 註冊')}</button>}>
      {l('登录后查看此页面。','Sign in to see this page.','登入後檢視此頁。')}</Blank>;
  }
  switch (page) {
    case 'player': case 'personal': return <PersonalPage key={id}/>;
    case 'friends': return <FriendsPage/>;
    case 'squads': return <SquadPage key={id}/>;
    case 'lobby': return <DuoBoard key={id}/>;
    case 'privacy': return <PrivacyPage key={user?.id}/>;
    case 'admin': return <ModerationPage key={user?.id}/>;
    case 'security': return <SecurityPage key={user?.id}/>;
    case 'growth': return <GrowthPage key={user?.id}/>;
    case 'leaderboard': return <LeaderboardPage/>;
    case 'games': return <GamesPage/>;
    case 'game': return <GamePage key={id}/>;
    case 'events': return <EventsPage key={id}/>;
    case 'library': return <LibraryPage/>;
    case 'tag': case 'bookmarks': case 'forum': return <ForumPage/>;
    case 'post': return <PostDetail key={id}/>;
    default: return <HomePage/>;
  }
}

function Dialogs() {
  const { modal, close, user, l } = useHub();
  switch (modal) {
    case 'auth': case 'signup': return user?null:<AuthDialog key={modal}/>;
    case 'search': return <SearchDialog/>;
    case 'submit': return <RouteBoundary fallback={
      <Sheet title={l('编辑器未能加载','Editor unavailable','編輯器無法載入')} onClose={close}>
        <button className="btn soft" onClick={()=>location.reload()}><RefreshCw size={16}/>{l('重新加载','Reload','重新載入')}</button>
      </Sheet>}>
      <Suspense fallback={<div className="toast" role="status"><Spinner/>{l('打开编辑器…','Opening editor…','開啟編輯器…')}</div>}>
        <CreatePostDialog/>
      </Suspense>
    </RouteBoundary>;
    case 'edit': return <EditProfileDialog/>;
    case 'share': return <ShareProfileDialog/>;
    case 'notifications': return <NotificationsDialog/>;
    case 'stories': return user?<RouteBoundary fallback={<Sheet title={l('好友动态','Friend stories','好友動態')} onClose={close}>
      <Blank action={<button className="btn soft" onClick={()=>location.reload()}>{l('重新加载','Reload','重新載入')}</button>}>
        {l('动态暂时无法载入','Unable to load stories','動態暫時無法載入')}</Blank></Sheet>}>
      <Suspense fallback={<div className="toast" role="status"><Spinner/>{l('打开动态…','Opening stories…','開啟動態…')}</div>}>
        <FriendStoryViewer key={user.id}/>
      </Suspense></RouteBoundary>:null;
    case 'event': return <EventDialog/>;
    case 'add': return <AddFriendDialog open onOpenChange={next => { if (!next) close(); }}/>;
    case 'invite': return user?<InviteDialog/>:null;
    case 'party': return user?<PartyInbox/>:null;
    case 'match': return user?.accessToken ? <RandomMatchDialog/> : null;
    default: return null;
  }
}

function Shell() {
  useStoryEntry();
  const {needsReady}=useTeam();
  const { page, id, posts, byId, players, failed, refresh, l, language, toast, user } = useHub();
  const main=useRef<HTMLElement>(null);
  // Keyboard and assistive technology clicks have no pointer click count.
  // Avoid moving focus on a load, a data refresh, or a pointer-driven visit.
  const keyboard=useRef(false);
  useEffect(()=>{
    const record=(e: MouseEvent)=>{keyboard.current=e.detail===0;};
    document.addEventListener('click',record,true);
    return ()=>document.removeEventListener('click',record,true);
  },[]);
  useLayoutEffect(()=>{
    const move=keyboard.current;
    keyboard.current=false;
    if(move&&!document.querySelector('[role="dialog"]')) main.current?.focus({preventScroll:true});
  },[page]);
  // Route chunks may still be suspended. Resolve the label from the route
  // and its data, independent of when the page heading mounts.
  function title(){
    switch(page){
      case 'home': return '';
      case 'lobby': return l('组队大厅','Duo lobby','組隊大廳');
      case 'squads': return user?l('组队大厅','Squad lobby','組隊大廳'):l('多人组队','Squads','多人組隊');
      case 'forum': return l('社区','Community','社群');
      case 'post': return posts.find(p=>p.id===id)?.title||l('帖子详情','Post','貼文詳情');
      case 'player': return byId.get(id)?.name||players.find(p=>p.wasdNumber===id)?.name||l('玩家主页','Player profile','玩家主頁');
      case 'personal': return user?.name||l('我的','Me','我的');
      case 'game': {
        const game=gameFor(id);
        return game?gameTitle(game,language):l('游戏分区','Game hubs','遊戲分區');
      }
      case 'games': return l('游戏分区','Game hubs','遊戲分區');
      case 'friends': return l('我的好友','Friends','我的好友');
      case 'growth': return l('成长中心','Progress','成長中心');
      case 'leaderboard': return l('玩家排行榜','Leaderboard','玩家排行榜');
      case 'events': return l('社区活动','Events','社群活動');
      case 'bookmarks': return l('我的收藏','Saved posts','我的收藏');
      case 'tag': return '#'+id;
      case 'library': return l('我的游戏库','My games','我的遊戲庫');
      case 'security': return l('账号安全中心','Account security','帳號安全中心');
      case 'privacy': return l('隐私与安全','Privacy & safety','隱私與安全');
      case 'admin': return l('社区管理','Moderation','社群管理');
    }
  }
  const name=title()||l('随机双排，找游戏队友','Random duos · Find a teammate','隨機雙排，找遊戲隊友');
  useEffect(() => {
    document.title = needsReady ? l('匹配成功，等待准备','Duo found · Ready up','配對成功，等待準備')+' · WASD' :
      page === 'home' ? 'WASD · ' + name : name + ' · WASD';
    document.documentElement.lang = language;
  },[page,name,language,l,needsReady]);
  return <>
    <a className="skip-main" href="#main-content" onClick={event=>{
      // The app owns the URL hash, so preserve it when skipping the header.
      event.preventDefault();
      window.scrollTo({top:0,behavior:'instant'});
      main.current?.focus({preventScroll:true});
    }}>{l('跳到主要内容','Skip to main content','跳到主要內容')}</a>
    <Navigation/>
    <main id="main-content" aria-label={name} tabIndex={-1} ref={main} className={'wrap site-main'+(page==='home'?' match-page':page==='forum'?' stream-page':'')}>
      <SecurityReminder/>
      {failed && <div className="load-error" role="alert">
        {l('部分内容加载失败，请检查连接。','Some data could not be loaded. Check your connection.','部分內容載入失敗，請檢查連線。')}
        <button className="text-link" onClick={refresh}><RefreshCw size={15}/>{l('重试','Retry','重試')}</button>
      </div>}
      {page!=='privacy'&&!!user?.mutedUntil&&user.mutedUntil>Date.now()&&<div className="mute-notice" role="status">
        <BellOff size={17}/><span>{l('暂时无法发言，解除时间','Posting and chat paused until','暫時無法發言，解除時間')}
        {' '}{new Date(user.mutedUntil).toLocaleString(language)}</span>
      </div>}
      {/* Friends tabs share the same search and undo controls. */}
      <RouteBoundary key={page==='friends'?page:page+'/'+id} fallback={<Blank action={<button className="btn soft" onClick={()=>location.reload()}>
        <RefreshCw size={16}/>{l('重新加载','Reload','重新載入')}</button>}>
        {l('页面暂时无法打开，请检查网络或刷新到最新版本。','Check your connection or reload the latest version.','頁面暫時無法開啟，請檢查網路或更新到最新版本。')}</Blank>}>
        <Suspense fallback={<Spinner/>}><Content main={main}/></Suspense>
      </RouteBoundary>
    </main>
    {user&&<><PartyDock/><SquadDock/></>}
    <Dialogs/>
    <FriendChatDialog/>
    {toast && <div className="toast" role="status">{toast}</div>}
  </>;
}

export default function App() {
  useEffect(() => { registerServiceWorker(); },[]);
  return <ThemeProvider><LanguageProvider><UserProvider>
    <HubProvider><CommunityProvider><DuoProvider><Shell/></DuoProvider></CommunityProvider></HubProvider>
  </UserProvider></LanguageProvider></ThemeProvider>;
}
