import {FlexibleGames,FlexibleHint} from './FlexibleGames';
import {useOrderedGames} from './GameCatalog';
import { Sheet } from './Surface';
import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, Check, Clock3, Coffee, Headphones, Loader2, Mic, MicOff, Search, Swords, X, Zap, Minus, UsersRound, History, Radio, ChevronRight } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useUser } from '../contexts/UserContext';
import { useTeam } from '../contexts/DuoContext';
import {type NewsLayout} from '../hooks/useCommunityStats';
import { type Options,type WaitState } from '../hooks/useDuo';
import {PausedSearch,WaitTools} from './WaitTools';
import { MatchingForumFeed } from './MatchingForumFeed';
import { loadOptions,readPrefs } from '../utils/duoPrefs';
import { searchOptions } from '../utils/duoRank';
import { RankPicker,RankHint } from './DuoRanks';
import { MatchOptions,SearchPreferences } from './MatchOptions';
import { InviteNotice } from './Party';
import { VirtualLobby } from './VirtualLobby';
import { GameIcon, Portrait } from './ui/portrait';
import { useHub } from '../contexts/HubContext';
import { games, gameMatches } from '../utils/games';
import { queueLink } from '../utils/runtime';
import { Copy } from './Surface';
import '../styles/duo.css';
import '../styles/board.css';
import '../styles/recent.css';

export function BoardOption({listed,change,disabled,waiting=false}:{
  listed:boolean;change:(on:boolean)=>void;disabled?:boolean;waiting?:boolean;
}){
  const {l,go}=useHub();
  const label=l('在大厅匿名招募','List anonymously','在大廳匿名招募');
  return <div className={'board-option'+(listed?' on':'')}>
    <div>
      <button type="button" role="switch" aria-checked={listed} aria-label={label}
        onClick={()=>change(!listed)} disabled={disabled}>
        <Radio size={17}/>{waiting&&listed?l('大厅招募中','Listed in lobby','大廳招募中'):label}<span/>
      </button>
      {!waiting&&<button type="button" className="board-view" onClick={()=>go('lobby')}>
        {l('看大厅','Browse','看大廳')}<ChevronRight size={14}/>
      </button>}
    </div>
    {(listed||waiting)&&<small>{waiting&&listed?
      l('关闭只撤下招募，保留排队进度。','Switch off to unlist and keep your place.','關閉只撤下招募，保留排隊進度。'):
      l('登录玩家可按条件加入。招募不显示昵称、段位或游戏 ID。','Signed-in players can join based on your settings. Listings hide your name, rank and game ID.',
        '登入玩家可按條件加入。招募不顯示暱稱、段位或遊戲 ID。')}</small>}
  </div>;
}

function Setup({ join, pending }: { join: (settings: Options,listed:boolean,community?:boolean,news?:NewsLayout) => void; pending: boolean }) {
  const { t,l } = useLanguage();
  const { invite,outgoing,showInvites,recruitment,choose,ranks,selection }=useTeam();
  const { preferred,user,go,page,interests,newsOrigin } = useHub();
  const uid=user?.id||'';
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const [options, setOptions] = useState<Options>(() => {
    const initial=loadOptions(preferred,uid);
    return !(page==='forum'&&preferred)&&!recruitment&&selection.extraGames?.length&&selection.game===initial.game?selection:{...initial,...recruitment};
  });
  const [listed,setListed]=useState(!!recruitment&&!muted);
  const [query, setQuery] = useState('');
  const [expanded,expand]=useState(false);
  const matching=useOrderedGames().filter(game=>gameMatches(game,query));
  const filtered=expanded||query?matching:matching.filter((g,i)=>g.id===options.game||i<(matching.slice(0,8).some(x=>x.id===options.game)?8:7));

  const {ranked,rank,blocked}=ranks.forSearch(options);
  const canUseGame=filtered.some(game=>game.id===options.game);

  function select(changes: Partial<Options>) {
    const next = { ...options, ...(changes.game?{...readPrefs(uid,changes.game),extraGames:undefined}:{}), ...changes };
    choose(next);
    setOptions(next);
  }

  return (
    <div className="duo-setup">
      <div className="duo-options">
        <fieldset className="duo-options-body" disabled={pending||!!ranks.writing}>
          <div className="duo-section">
            <button type="button" className="switch-squad" disabled={!canUseGame} onClick={()=>go('squads',options.game)}>
              <UsersRound size={16}/>{l('多人组队','Squads','多人組隊')} · 2–5
            </button>
            <div className="duo-section-label">
              <h3>{t('duo.game')}</h3>
              <label className="duo-filter">
                <Search size={15} />
                <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                  placeholder={t('duo.search')} aria-label={t('home.search')} />
              </label>
            </div>
            <div className="duo-games">
              {filtered.map(game => (
                <button type="button" key={game.id} aria-pressed={game.id === options.game||!!options.extraGames?.includes(game.id)}
                  onClick={() => select({ game: game.id })}>
                  <GameIcon game={game}/>
                  {t('duo.game.' + game.id)}
                  {(game.id === options.game||options.extraGames?.includes(game.id)) && <Check size={15} />}
                </button>
              ))}
              {!filtered.length && <p>{t('duo.noGame')}</p>}
            </div>
            {!query&&<button type="button" className="duo-expand" onClick={()=>expand(!expanded)}>
              {expanded?l('收起','Show less','收起'):l('全部游戏','All games','全部遊戲')+' · '+games.length}</button>}
            <FlexibleGames options={options} apply={v=>{choose(v);setOptions(v);setQuery('');if(v.game!==options.game)setListed(false);}}/>
            <FlexibleHint options={options}/>
          </div>
          <div className="duo-section">
            <h3>{t('duo.mode')}</h3>
            <div className="duo-modes">
              {(['casual', 'competitive'] as const).map(mode => (
                <button type="button" key={mode} onClick={() => select({ mode })} aria-pressed={mode === options.mode}>
                  {mode === 'casual' ? <Coffee size={18} /> : <Swords size={18} />}{t('duo.' + mode)}
                </button>
              ))}
            </div>
          </div>
          <button type="button" role="switch" aria-checked={options.mic} className="duo-mic"
            onClick={() => select({ mic: !options.mic })}>
            {options.mic ? <Mic size={17} /> : <MicOff size={17} />}
            {t('duo.mic')}<span />
          </button>
          {ranked&&<div className="setup-rank">
            <RankPicker game={options.game} fallback={options.legacyRank} onSaved={code=>{
              select({legacyRank:'',sameRank:!!code&&!!options.sameRank});
            }}/>
            <RankHint game={options.game} fallback={options.legacyRank} strict={options.sameRank}/>
          </div>}
          <MatchOptions value={options} onChange={select} board={listed&&!muted}/>
          {!outgoing&&!muted&&<BoardOption listed={listed} change={setListed}/>}
        </fieldset>
      </div>
      <div className="duo-start-area">
        {!outgoing&&<InviteNotice/>}
        {outgoing?<button type="button" disabled={pending} className="duo-primary" onClick={()=>showInvites(outgoing.peer)}>
          <UsersRound size={18}/>{l('查看已发邀请','View sent invite','查看已發邀請')}
        </button>:<div className="duo-start">
          <button className="duo-secondary" type="button" onClick={()=>invite('',options)}
            disabled={pending||!canUseGame||!!ranks.writing}>
            <UsersRound size={18}/>{l('邀请好友','Invite friend','邀請好友')}
          </button>
          <button type="button" className="duo-primary" onClick={() => {
            select({});
            const community=page==='forum'&&!!preferred&&interests.enabled;
            const news=community&&preferred===options.game&&!options.extraGames?.length?newsOrigin:undefined;
            join(searchOptions(options,rank,listed&&!muted),listed&&!muted,community,news);
          }}
            disabled={pending||!canUseGame||blocked}>
            {pending ? <Loader2 className="animate-spin" size={19} /> : <Zap size={18} fill="currentColor" />}
            {listed&&!muted?l('开始招募','List & search','開始招募'):t('match.start')}
          </button>
        </div>}
      </div>
    </div>
  );
}

export function Waiting({ options, cancel, leaving, inline=false }: {
  inline?:boolean;
  options: WaitState;
  cancel: () => void;
  leaving: boolean;
}) {
  const { currentUser } = useUser();
  const { go } = useHub();
  const { duo }=useTeam();
  const { t,l } = useLanguage();
  const muted=!!currentUser?.mutedUntil&&currentUser.mutedUntil>Date.now();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  if(options.watchUntil)return <PausedSearch options={options} now={now} cancel={cancel}/>;
  const elapsed = Math.max(0, Math.floor((now - Date.parse(options.startedAt)) / 1000));
  const tools=<WaitTools key={options.ticketId} options={options} elapsed={elapsed} muted={muted}/>;
  const timer=<time role="timer" aria-label={l('已等待时间','Time waiting','已等待時間')}>{[Math.floor(elapsed/60),elapsed%60].map(n=>String(n).padStart(2,'0')).join(':')}</time>;
  const listing=(!muted||options.listed)&&<BoardOption listed={!!options.listed} change={duo.setListing} waiting disabled={!!duo.pending}/>;
  const share=<Copy label={l('复制匹配链接','Copy queue link','複製配對連結')} text={queueLink(options.game,options.mode)}/>;
  const browse=<button type="button" className="btn solid browse-while-waiting" onClick={()=>go('forum')} disabled={leaving}>
    {l('去社区逛逛','Browse community','去社群逛逛')}<ArrowRight size={16}/>
  </button>;
  if(inline)return <div className="inline-queue">
    <div className="queue-top">
      <h2>{t('match.searching')}</h2>
      <span><Clock3 size={17}/>{timer}</span>
    </div>
    <div className="queue-summary">
      <GameIcon game={games.find(g=>g.id===options.game)!}/>
      <div>
        <strong>{t('duo.game.'+options.game)} · {t('duo.'+options.mode)}</strong>
        <SearchPreferences value={options} elapsed={elapsed}/>
        {!options.sameMic&&<small>{options.mic?l('我能开麦','Mic on','我能開麥'):l('我不开麦','Mic off','我不開麥')}</small>}
      </div>
    </div>
    {listing}
    <div className="queue-actions">
      <button type="button" className="btn soft" disabled={leaving} onClick={cancel}>{l('取消匹配','Cancel search','取消配對')}</button>
      {browse}
    </div>
    {tools}
    <div className="queue-share">
      <span>{l('浏览其他页面时会继续匹配','Your search continues as you browse','瀏覽其他頁面時會繼續配對')}</span>{share}
    </div>
  </div>;
  return (
    <div className="duo-wait">
      <div className="duo-scan">
        <div className="duo-radar">
          <Portrait avatar={currentUser?.avatar} name={currentUser?.name} size={68}/>
        </div>
        <h3>{t('match.searching')}</h3>
        <p>{t('duo.game.' + options.game)} · {t('duo.' + options.mode)}</p>
        <SearchPreferences value={options} elapsed={elapsed}/>
        {timer}
        <button type="button" className="duo-secondary" onClick={cancel} disabled={leaving}>{t('match.cancel')}</button>
        {browse}
        {listing}
        {tools}
        <div className="queue-link">
          {share}
          <small>{l('朋友点开后可加入同一公开队列。','Friends can join the same public queue.','朋友點開後可加入同一公開佇列。')}</small>
        </div>
      </div>
      <div className="duo-feed">
        <h3>{t('match.browseForum')}</h3>
        <MatchingForumFeed />
      </div>
    </div>
  );
}

export function RandomMatchDialog() {
  const {t,l}=useLanguage();
  const {close,go}=useHub();
  const {duo,current,squad}=useTeam();
  const { match, notice, pending, disconnected, join, leave, ready, send } = duo;
  const ongoing=match.status!=='idle'||!!pending||!!current;
  const fold=l('收起双排','Minimize duo','收起雙排');
  const found = match.status === 'found';
  if(squad&&!ongoing)return <Sheet title={l('已加入小队','In a squad','已加入小隊')} onClose={close}>
    <div className="stack"><p>{l('请先离开多人队伍，再开始双排。','Leave your squad before joining a duo.','請先離開多人隊伍，再開始雙排。')}</p>
      <button className="btn solid" onClick={()=>go('squads')}>{l('返回小队','My squad','返回小隊')}</button></div></Sheet>;
  const leaving = pending === 'leave';
  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !leaving) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="duo-overlay" />
        <Dialog.Content className={'duo-dialog duo-' + match.status}
          onInteractOutside={event => { if (found) event.preventDefault(); }}>
          <header className="duo-heading">
            <div className="duo-emblem">{found ? <Headphones size={23} /> : <Zap size={21} fill="currentColor" />}</div>
            <div>
              <Dialog.Title aria-live="polite" aria-atomic="true">{found&&match.privateRoom?l('好友双排','Friends duo','好友雙排'):t(found ? 'match.found' : 'match.randomDuo')}</Dialog.Title>
              <Dialog.Description>{found
                ? t('duo.game.' + match.game) + ' · ' + t('duo.' + match.mode)
                : t('duo.desc')}</Dialog.Description>
            </div>
            {!ongoing&&<button type="button" className="duo-recent-entry" onClick={()=>go('friends','recent')}
              aria-label={l('最近队友','Recent teammates','最近隊友')} title={l('最近队友','Recent teammates','最近隊友')}>
              <History size={17}/><span>{l('最近队友','Recent','最近隊友')}</span>
            </button>}
            <Dialog.Close className="duo-close" disabled={leaving} aria-label={ongoing?fold:t('duo.close')} title={ongoing?fold:t('duo.close')}>
              {ongoing?<Minus size={19}/>:<X size={19}/>}
            </Dialog.Close>
          </header>
          {(notice || disconnected) && <p role="alert" className="duo-notice">
            {t(notice || 'chat.reconnecting')}
          </p>}
          {match.status === 'idle' && (pending === 'resume' || current || leaving
            ? <p className="duo-notice">{t('common.loading')}</p>
            : <Setup join={join} pending={Boolean(pending)} />)}
          {match.status === 'searching' && <Waiting options={match} cancel={() => leave(false)} leaving={leaving} />}
          {match.status === 'found' && <VirtualLobby
            key={match.matchId} room={match} onSend={send} onReady={ready} onLeave={() => leave(true)}
            confirming={pending === 'ready'} leaving={leaving} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
