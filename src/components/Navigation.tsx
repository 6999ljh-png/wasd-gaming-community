import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Appearance } from './Appearance';
import { Type, Bell, Bookmark, ChevronDown, CircleUserRound, UsersRound, Gamepad2, Globe2, Library, LogOut,
  Medal, Menu, MessagesSquare, Moon, Plus, Search, Sun, Trophy, Users, Zap, CalendarDays, ShieldCheck, SquarePen } from 'lucide-react';
import { useCommunity } from '../contexts/CommunityContext';
import { useUser } from '../contexts/UserContext';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useHub, type Page } from '../contexts/HubContext';
import { Portrait } from './ui/portrait';

export function Wordmark() {
  return <span className="wordmark" aria-hidden="true">
    <svg width="42" height="34" viewBox="0 0 48 36" fill="none">
      <path d="M3 5h10l6 17 6-13h8L21 33h-7L3 5Z" fill="#a393ff" />
      <path d="M21 3h8l6 15 5-13h8L37 33h-6L21 3Z" fill="#815bff"/>
      <path d="M0 5h7l3 8H3L0 5Z" fill="#c8baff"/>
    </svg>
    WASD
  </span>;
}

export function Navigation() {
  const { user, page, go, open, notes, l, notify, errorText, member } = useHub();
  const { t, language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { logout } = useUser();
  const { friends, unread, social, party, stories } = useCommunity();
  const [menu, setMenu] = useState(false);
  const [display, setDisplay] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const count = party.invitations.filter(i=>!i.outgoing&&i.expires>Date.now()).length+social.requests.filter(r=>r.incoming).length+friends.reduce((sum, f) => sum + (unread[f.id] || 0),0);
  const storyCount=stories.fresh.length;
  const storyHint=storyCount?l(storyCount+' 位好友更新了动态',storyCount===1?'1 friend posted':storyCount+' friends posted',storyCount+' 位好友更新了動態'):undefined;
  const alerts = notes.filter(n => !n.read).length+Number(!!party.current?.alertAt)+Number(storyCount>0);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!area.current?.contains(e.target as Node)) setMenu(false); };
    const dismissMenu = () => {
      if (!menu) return;
      setMenu(false);
      // A shortcut can open search while its original trigger is being unmounted.
      toggle.current?.focus({preventScroll:true});
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissMenu();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('[role=dialog]')) { dismissMenu(); open('search'); }
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown',key);
    return () => { document.removeEventListener('pointerdown',outside); document.removeEventListener('keydown',key); };
  }, [menu,open]);
  const pages:{key:Page;title:string;icon:typeof Zap}[]=[
    {key:'home',title:l('匹配','Match','配對'),icon:Zap},
    {key:'lobby',title:l('组队','Teams','組隊'),icon:UsersRound},
    {key:'forum',title:l('社区','Community','社群'),icon:MessagesSquare},
    {key:'friends',title:t('nav.friends'),icon:Users},
    {key:'personal',title:l('我的','Me','我的'),icon:CircleUserRound},
  ];
  const search = l('搜索','Search','搜尋');
  const publish = l('发帖','Post','發文');
  const active=page==='squads'?'lobby':['security','privacy','admin','growth','library','bookmarks','player'].includes(page)?'personal':
    ['game','games','post','tag','events','leaderboard'].includes(page)?'forum':page;
  const visit = (target:Page) => {
    if (['friends','personal','bookmarks','library'].includes(target)) member(() => go(target));
    else go(target);
  };
  return <>
  <header className="topbar">
    <div className="wrap top-inner">
      <button className="brand" aria-label="WASD" onClick={() => go('home')}><Wordmark /></button>
      <nav aria-label={l('主导航','Main navigation','主導覽')}
        style={{'--active-tab':pages.findIndex(item=>item.key===active)} as CSSProperties}>
        {pages.map(({key,title,icon: Icon}) =>
          <button key={key} aria-label={title} aria-description={key==='forum'?storyHint:key==='friends'&&count?
            l(count+' 条待处理消息',count+' pending',count+' 則待處理訊息'):undefined} className="nav-item"
            aria-current={active === key ? 'page' : undefined}
            onClick={() => visit(key)}>
            <Icon size={18} fill={key === 'home' ? 'currentColor':'none'} />
            <span>{title}</span>
            {key==='forum'&&storyCount>0&&<i className="story-dot" aria-hidden="true" title={storyHint}/>}
            {key === 'friends' && count > 0 && <b className="bubble">{Math.min(99,count)}</b>}
          </button>)}
      </nav>
      <div className="site-tools">
        <button className="global-search" aria-label={search} aria-haspopup="dialog" onClick={() => open('search')}>
          <Search size={17}/><span>{l('搜索全站','Search WASD','搜尋全站')}</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
        {page!=='home'&&<button className={page==='forum'?'btn publish forum-post':'btn solid publish'} aria-label={publish} aria-haspopup="dialog" onClick={() => open('submit')}>
          {page==='forum'?<SquarePen size={16}/>:<Plus size={18} strokeWidth={2.5}/>}<span>{publish}</span>
        </button>}
        {user && <button className="tool bell" aria-haspopup="dialog"
          aria-description={alerts?l(alerts+' 条新通知',alerts+' new notifications',alerts+' 則新通知'):undefined}
          aria-label={l('通知','Notifications','通知')} onClick={() => open('notifications')}>
          <Bell size={20}/>{alerts > 0 && <i title={String(alerts)} aria-hidden="true"/>}
        </button>}
        {!user && <button className="btn soft sign" aria-haspopup="dialog" onClick={() => open('auth')} aria-label={l('登录或注册','Sign in or register','登入或註冊')}>{t('auth.login')}<span className="sign-up-word"> / {t('auth.signup')}</span></button>}
        <div ref={area} className="account-menu" onBlur={e=>{
          if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))setMenu(false);
        }}>
          <button ref={toggle} className="menu-toggle" aria-label={user?.name || l('菜单','Menu','選單')} aria-controls={menu?'account-links':undefined} aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {user ? <><Portrait size={35} name={user.name} avatar={user.avatar} online /><ChevronDown size={14}/></> : <Menu size={20}/>}
          </button>
          {menu && <div id="account-links" className="flyout" onClick={() => setMenu(false)}>
            {user && <div className="fly-title"><b>{user.name}</b>
              <small>{'LV. ' + user.level}</small></div>}
            <button onClick={() => visit('personal')}><CircleUserRound/>{t('auth.profile')}</button>
            {user && <button onClick={() => go('growth')}><Medal/>{l('成长中心','Progress','成長中心')}</button>}
            {user && <button onClick={() => go('security')}><ShieldCheck/>{l('账号安全中心','Account security','帳號安全中心')}</button>}
            {user && <button onClick={() => open('edit')}><SquarePen/>{t('personal.editProfile')}</button>}
            <button onClick={() => visit('bookmarks')}><Bookmark/>{l('我的收藏','Saved','我的收藏')}</button>
            <button onClick={() => visit('library')}><Library/>{l('我的游戏库','My games','我的遊戲庫')}</button>
            <hr/>
            {user&&<button className="duo-settings" onClick={()=>open('match')}><Zap/>{l('双排设置','Duo settings','雙排設定')}</button>}
            {page==='home'&&<button onClick={()=>open('submit')}><Plus/>{publish}</button>}
            <button onClick={() => visit('games')}><Gamepad2/>{l('游戏分区','Games','遊戲分區')}</button>
            <button onClick={() => visit('events')}><CalendarDays/>{l('社区活动','Events','社群活動')}</button>
            <button onClick={() => visit('leaderboard')}><Trophy/>{t('nav.leaderboard')}</button>
            <hr/>
            <button aria-haspopup="dialog" onClick={()=>setDisplay(true)}>
              <Type/>{l('外观与阅读','Display & reading','外觀與閱讀')}
            </button>
            <button onClick={toggleTheme}>{theme === 'dark' ? <Sun/> : <Moon/>}{t(theme === 'dark' ? 'theme.light' : 'theme.dark')}</button>
            <button onClick={() => setLanguage(language === 'zh-CN' ? 'zh-TW' : language === 'zh-TW' ? 'en' : 'zh-CN')}>
              <Globe2/>{t('lang.' + language)} → {language === 'zh-CN' ? '繁體中文' : language === 'zh-TW' ? 'English' : '简体中文'}
            </button>
            {user && <button className="danger-text" onClick={async () => {
              try { await logout(); go('home'); } catch { notify(errorText); }
            }}><LogOut/>{l('退出登录','Sign out','登出')}</button>}
          </div>}
        </div>
      </div>
    </div>
  </header>
  {display&&<Appearance trigger={toggle} close={()=>setDisplay(false)}/>}
  </>;
}
