import {NowWaiting} from './Evening';
import {FlexibleGames,FlexibleHint} from './FlexibleGames';
import { useState } from 'react';
import { ArrowRight,Check,ChevronDown,Coffee,Gamepad2,Globe2,Mic,MicOff,Search,ShieldCheck,SlidersHorizontal,Swords,Zap } from 'lucide-react';
import { useTeam } from '../contexts/DuoContext';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { Options } from '../hooks/useDuo';
import { readPrefs,regions,type Region } from '../utils/duoPrefs';
import { gameFor,gameMatches,gameTitle } from '../utils/games';
import { useOrderedGames } from './GameCatalog';
import { clearFilters,searchOptions } from '../utils/duoRank';
import { RankHint,RankPicker } from './DuoRanks';
import { GameStrip } from './GameStrip';
import { ruleNames } from './GameRules';
import { MatchOptions,useDuoLabels } from './MatchOptions';
import { BoardOption } from './RandomMatchDialog';
import { GameIcon } from './ui/portrait';
import { Sheet } from './Surface';

function GamePicker({selected,pick,close}:{selected:string;pick:(id:string)=>void;close:()=>void}){
  const {l,t,language}=useLanguage();
  const [query,setQuery]=useState('');
  const choices=useOrderedGames().filter(g=>gameMatches(g,query));
  return <Sheet className="match-picker" title={l('选择匹配游戏','Choose a game','選擇配對遊戲')} onClose={close}>
    <label className="search-input">
      <Search size={18}/>
      <input type="search" value={query} aria-label={t('home.search')} maxLength={64}
        placeholder={l('搜索游戏名、拼音、简称','Game name or abbreviation','搜尋遊戲名稱、拼音、簡稱')}
        onChange={e=>setQuery(e.target.value)}/>
    </label>
    <div className="picker-grid">
      {choices.map(g=><button key={g.id} type="button" aria-pressed={selected===g.id} onClick={()=>pick(g.id)}>
        <span><GameIcon game={g}/>{selected===g.id&&<i><Check size={13} strokeWidth={3.5}/></i>}</span>
        {gameTitle(g,language)}
      </button>)}
    </div>
    {!choices.length&&<p role="status">{t('duo.noGame')}</p>}
  </Sheet>;
}

function MorePreferences({value,listed,canList,close,apply}:{
  value:Options;listed:boolean;canList:boolean;close:()=>void;apply:(options:Options,listed:boolean)=>void;
}){
  const {l,language}=useLanguage();
  const [draft,update]=useState(value);
  const [publish,toggle]=useState(listed);
  return <Sheet className="match-prefs" title={l('更多筛选','More filters','更多篩選')}
    subtitle={gameTitle(gameFor(value.game)!,language)} onClose={close}>
    <MatchOptions value={draft} advanced onChange={changes=>update({...draft,...changes})}/>
    {canList&&<BoardOption listed={publish} change={toggle}/>}
    <div className="pref-actions">
      <button className="btn soft" onClick={()=>{
        update(clearFilters(draft));
        toggle(false);
      }}>{l('清空筛选','Reset filters','清空篩選')}</button>
      <button className="btn solid" onClick={()=>apply(draft,canList&&publish)}>
        <Check size={17}/>{l('应用筛选','Apply filters','套用篩選')}
      </button>
    </div>
  </Sheet>;
}

export function QuickMatch(){
  const {l,user,open,go,language}=useHub();
  const {t}=useLanguage();
  const {duo,selection,choose,ranks,outgoing,showInvites,squad}=useTeam();
  const [sheet,setSheet]=useState<'games'|'preferences'|'pick-first'>();
  const [listing,setListing]=useState(false);
  const {names,focus,speech}=useDuoLabels();
  const {game,mode,region,mic,sameMic,style,language:voice,rules,legacyRank,sameRank}=selection;
  const {ranked,rank,blocked}=ranks.forSearch(selection);
  const canList=!!user&&!((user.mutedUntil||0)>Date.now())&&!outgoing&&!squad;
  const listed=canList&&listing;
  const more=l('更多筛选','More filters','更多篩選');
  const tags=[
    sameMic&&(mic?l('只找能开麦的队友','Voice only','只找能開麥的隊友'):l('只找不开麦的队友','No voice','只找不開麥的隊友')),
    ranked&&sameRank&&l('仅同段位','Same rank only','僅同段位'),
    ...ruleNames(rules,language,game),style&&style!=='any'&&focus[style],
    voice&&voice!=='any'&&speech[voice],listed&&l('大厅匿名招募','List anonymously','大廳匿名招募'),
  ].filter(Boolean);
  function pick(id:string){
    if(game!==id||selection.extraGames?.length){
      // Preselected server and mic survive the very first game choice. After
      // that, switching games always restores that game's own preferences.
      choose({...selection,...(game&&game!==id?readPrefs(user?.id||'',id):{}),game:id,extraGames:undefined});
      setListing(false);
    }
    setSheet(sheet==='pick-first'?'preferences':undefined);
  }
  function start(){
    if(squad)return go('squads');
    if(outgoing)return showInvites(outgoing.peer);
    if(!game)return setSheet('games');
    if(!user)return open('auth');
    if(blocked)return;
    choose(selection);
    duo.join(searchOptions(selection,rank),listed);
  }
  const title=squad?l('返回我的小队','Return to squad','返回我的小隊'):
    outgoing?l('查看已发邀请','View sent invite','查看已發邀請'):
    !game?l('选游戏，找队友','Choose a game to match','選遊戲，找隊友'):!user?l('登录后开始匹配','Sign in to match','登入後開始配對'):
    listed?l('匿名招募并匹配','List & match','匿名招募並配對'):l('开始随机匹配','Start random duo','開始隨機配對');
  return <div className="quick-match">
    <GameStrip picker={{selected:game,extra:selection.extraGames,pick,showAll:()=>setSheet('games')}}/>
    <div className="quick-modes" role="group" aria-label={t('duo.mode')}>
      {(['casual','competitive'] as const).map(item=><button type="button" key={item}
        aria-pressed={mode===item} onClick={()=>choose({...selection,mode:item})}>
        {item==='casual'?<Coffee size={18}/>:<Swords size={18}/>}{t('duo.'+item)}
      </button>)}
    </div>
    <div className={'quick-fields'+(ranked?' has-rank':'')}>
      <label>
        <Globe2 size={17}/><span>{region==='any'?l('区服不限','Any server','不限區服'):names[region]}</span><ChevronDown size={14}/>
        <select aria-label={l('游戏区服','Server','遊戲區服')} value={region}
          onChange={e=>choose({...selection,region:e.target.value as Region})}>
          {regions.map(r=><option key={r} value={r}>{names[r]}</option>)}
        </select>
      </label>
      <button type="button" className="quick-voice" aria-pressed={mic}
        aria-label={l('我的游戏语音','My in-game voice','我的遊戲語音')} onClick={()=>choose({...selection,mic:!mic})}>
        {mic?<Mic className="mic-on" size={17}/>:<MicOff size={17}/>}
        <span>{mic?l('我能开麦','Mic on','我能開麥'):l('我不开麦','Mic off','我不開麥')}</span>
      </button>
      {ranked&&<RankPicker game={game} fallback={legacyRank}/>}
    </div>
    {ranked&&<RankHint game={game} fallback={legacyRank} strict={sameRank}/>}
    <FlexibleHint options={selection}/>
    <button type="button" className="btn solid match-launch" onClick={start}
      disabled={!!duo.pending||!!user&&!squad&&!outgoing&&blocked}>
      {squad||outgoing?<ArrowRight size={20}/>:game?<Zap size={21} fill="currentColor"/>:<Gamepad2 size={22}/>}{title}
    </button>
    <div className="quick-filters">
      <button type="button" aria-label={more} onClick={()=>setSheet(game?'preferences':'pick-first')}>
        <SlidersHorizontal size={15}/>{more}{!!tags.length&&<b>{tags.length}</b>}
      </button>
      <FlexibleGames options={selection} apply={v=>{choose(v);if(v.game!==game)setListing(false);}}/>
      {!!tags.length&&<>
        <button type="button" className="quick-tags" aria-label={tags.join(' · ')} onClick={()=>setSheet('preferences')}>
          {tags.map((tag,index)=><span key={index}>{tag}</span>)}
        </button>
        <button type="button" className="quick-reset" onClick={()=>{choose(clearFilters(selection));setListing(false);}}>
          {l('一键清除','Clear all','一鍵清除')}
        </button>
      </>}
    </div>
    <div className="match-privacy"><ShieldCheck size={15}/>{t('duo.privacy')}</div>
    <NowWaiting pick={id=>{pick(id);document.querySelector('.quick-match')?.scrollIntoView({block:'nearest'});}}/>
    {(sheet==='games'||sheet==='pick-first')&&<GamePicker selected={game} pick={pick} close={()=>setSheet(undefined)}/>}
    {sheet==='preferences'&&game&&<MorePreferences key={game} value={selection}
      listed={listed} canList={canList} close={()=>setSheet(undefined)}
      apply={(options,show)=>{choose(options);setListing(show);setSheet(undefined);}}/>}
  </div>;
}
