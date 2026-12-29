import {useState} from 'react';
import {Check,ChevronRight,Search,Shuffle} from 'lucide-react';
import {useTeam} from '../contexts/DuoContext';
import {useLanguage} from '../contexts/LanguageContext';
import {useHub} from '../contexts/HubContext';
import type {Options} from '../hooks/useDuo';
import {readPrefs} from '../utils/duoPrefs';
import {gameFor,gameMatches,gameTitle} from '../utils/games';
import {GameIcon} from './ui/portrait';
import {useOrderedGames} from './GameCatalog';
import {Sheet} from './Surface';

export function FlexibleGames({options,apply,wide=false}:{wide?:boolean;options:Options;apply:(v:Options)=>void}){
  const {l}=useHub();
  const [opened,setOpen]=useState(false);
  const n=options.extraGames?.length||0;
  return <>
    <button type="button" className="flex-picker" onClick={()=>setOpen(true)}
      aria-haspopup="dialog" aria-label={l('随缘匹配','Flexible match','隨緣配對')} data-on={n>0}>
      <Shuffle size={wide?18:15}/>{l('随缘匹配','Flexible match','隨緣配對')}{n>0&&<b>{n+1}</b>}
      {wide&&<span>{n?l('编辑游戏','Edit games','編輯遊戲'):l('可同时选多款游戏','Pick multiple games','可同時選多款遊戲')}<ChevronRight size={15}/></span>}
    </button>
    {opened&&<Choices options={options} close={()=>setOpen(false)} apply={v=>{apply(v);setOpen(false);}}/>}
  </>;
}

function Choices({options,apply,close}:{options:Options;apply:(v:Options)=>void;close:()=>void}){
  const {l,user,language}=useHub();
  const {t}=useLanguage();
  const games=useOrderedGames();
  const [picks,setPicks]=useState([options.game,...options.extraGames||[]].filter(Boolean));
  const [query,search]=useState('');
  const shown=games.filter(g=>gameMatches(g,query));
  const primary=gameFor(picks[0]);
  function save(){
    const [game,...extraGames]=picks;
    if(!game)return;
    apply({...options,...(options.game&&game!==options.game?readPrefs(user?.id||'',game):{}),
      game,extraGames:extraGames.length?extraGames:undefined});
  }
  function toggle(id:string){
    setPicks(current=>current.includes(id)?current.filter(g=>g!==id):[...current,id]);
  }
  return <Sheet className="match-picker flex-sheet" onClose={close}
    title={l('随缘匹配 · 有人就开','Flexible match','隨緣配對 · 有人就開')}
    subtitle={l('选多款愿意玩的游戏，任一款匹配成功就会停止其他搜索。','Pick games you want to play. The first match ends every other search.','選多款想玩的遊戲，任一款配對成功就會停止其他搜尋。')}>
    <label className="search-input"><Search size={17}/><input type="search" aria-label={t('home.search')} maxLength={64}
      value={query} onChange={e=>search(e.target.value)} placeholder={l('搜索游戏名、拼音、简称','Search games','搜尋遊戲名稱、拼音、簡稱')}/></label>
    <div className="flex-pickline">
      <strong>{l('已选','Selected','已選')} {picks.length} / {games.length}</strong>
      <button type="button" onClick={()=>setPicks([])} disabled={!picks.length}>{l('清空','Clear','清空')}</button>
      <button type="button" disabled={!shown.length} onClick={()=>setPicks([...new Set([...picks,...shown.map(g=>g.id)])])}>
        {query?l('选中搜索结果','Select results','選取搜尋結果'):l('全选','Select all','全選')}
      </button>
    </div>
    <div className="picker-grid">
      {shown.map(g=><button type="button" key={g.id} onClick={()=>toggle(g.id)} aria-pressed={picks.includes(g.id)}>
        <span><GameIcon game={g}/>{picks.includes(g.id)&&<i><Check size={13} strokeWidth={3}/></i>}</span>
        {gameTitle(g,language)}
      </button>)}
      {!shown.length&&<p role="status">{t('duo.noGame')}</p>}
    </div>
    <div className="flex-save">
      {primary&&<p><b>{l('首选','First pick','首選')} · {gameTitle(primary,language)}</b>{' '}
        {l('共用模式、区服和语音要求。竞技段位按各游戏档案读取，专属筛选与大厅招募只对首选生效。','Mode, server and voice settings apply to all. Ranks are per game. Custom filters and public listings apply to your first pick only.','共用模式、區服與語音要求。競技段位按各遊戲檔案讀取，專屬篩選與大廳招募只對首選生效。')}</p>}
      <button className="btn solid" type="button" disabled={!primary} onClick={save}>
        {picks.length===1?l('只匹配这款','Use this game only','只配對這款'):l('确认选择','Apply games','確認選擇')}
      </button>
    </div>
  </Sheet>;
}
export function FlexibleHint({options}:{options:Options}){
  const {l,user,language}=useHub();
  const {ranks}=useTeam();
  if(!options.extraGames?.length)return null;
  const {missing}=ranks.forSearch(options);
  const label=(game:string)=>gameTitle(gameFor(game)!,language);
  return <div className="flex-hint">
    <p>{l('随缘','Flexible','隨緣')} · {[options.game,...options.extraGames].map(label).join(' / ')}</p>
    {user&&!!missing.length&&<p role="alert">{l('仅同段位需要每款游戏都有已保存的段位。请移除这些游戏或关闭该筛选','Same-rank play needs a saved rank in every game. Remove these games or turn off the filter','僅同段位需要每款遊戲都有已儲存的段位。請移除這些遊戲或關閉該篩選')} · {missing.map(label).join(' / ')}</p>}
  </div>;
}
