import {useEffect,useState} from 'react';
import { ArrowUp,Check,ChevronRight,Gamepad2,Library,Plus,Radio,Search,UsersRound } from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {gameFor,gameMatches,games,gameTitle,genreLabel,type Game} from '../utils/games';
import {GameIcon} from './ui/portrait';
import {CommunityError} from '../utils/communityApi';
import {Blank,Sheet,Spinner} from './Surface';
import '../styles/catalog.css';

type Counts={game:string;n:number}[];
type Activity={duos:Counts;squads:Counts};
type Wish={title:string;votes:number;mine:number};

export function useOrderedGames(){
  const {user,library}=useHub();
  const favorites=Array.from(new Set([...(user?.gamePreferences||[]),
    ...library.filter(item=>item.status==='playing').map(item=>item.gameId)].map(id=>gameFor(id)?.id)));
  const rank=(g:Game)=>favorites.includes(g.id)?favorites.indexOf(g.id):999;
  return [...games].sort((a,b)=>rank(a)-rank(b));
}

function Requests({close,initial}:{close:()=>void;initial:string}){
  const {api,l,errorText}=useHub();
  const [items,set]=useState<Wish[]>(),[name,change]=useState(initial),[busy,wait]=useState(false),[error,warn]=useState('');
  useEffect(()=>{
    let live=true;
    void api<{wishes:Wish[]}>('/games/wishes').then(r=>{if(live)set(current=>current??r.wishes);}).catch(()=>{if(live)warn(errorText);});
    return ()=>{live=false;};
  },[api,errorText]);
  async function vote(title:string,support:boolean){
    if(busy||!title.trim())return;
    wait(true);warn('');
    try{
      await api('/games/wishes',{title,support});
      set((await api<{wishes:Wish[]}>('/games/wishes')).wishes);
      change(current=>current===title?'':current);
    }catch(e){
      const code=e instanceof CommunityError?e.status:0;
      warn(code===409?l('游戏已收录、已支持或已达到 10 票上限。','Already listed, already voted, or all 10 votes used.','遊戲已收錄、已支持或達到 10 票上限。'):
        code===400||code===406?l('请只填写游戏名，不要添加链接或联系方式。','Enter only the game title, without links or contact details.','請只填寫遊戲名稱，不要加連結或聯絡方式。'):
        code===423||code===429?l('暂时无法投票，请稍后再试。','Voting is paused. Try later.','暫時無法投票，請稍後再試。'):errorText);
    }finally{wait(false);}
  }
  return <Sheet title={l('想玩什么游戏？','Suggest a game','想玩什麼遊戲？')} onClose={close}>
    <form className="stack wish-list" onSubmit={e=>{e.preventDefault();void vote(name,true);}}>
      <p>{l('写下希望新增的游戏，或给已有提名投票。每人可同时支持 10 款，仅公开游戏名和票数。','Add a game or support a suggestion. Up to 10 votes. Only titles and totals are shown.','提名遊戲或給已有提名投票。每人可同時支持 10 款，僅公開遊戲名稱和票數。')}</p>
      <div className="wish-input">
        <input className="field" aria-label={l('提名游戏','Game title','提名遊戲')} value={name} onChange={e=>change(e.target.value)}
          maxLength={48} placeholder={l('输入游戏名','Enter game title','輸入遊戲名')}/>
        <button className="btn solid" disabled={!name.trim()||busy}><Plus size={16}/>{l('提名','Add','提名')}</button>
      </div>
      {error&&<small role="alert" className="form-error">{error}</small>}
      {!items&&!error?<Spinner/>:items?.map(row=><div key={row.title} className="wish-row">
        <strong>{row.title}</strong><button type="button" disabled={busy} onClick={()=>void vote(row.title,!row.mine)}
          className="btn soft" aria-pressed={!!row.mine}>
          {row.mine?<Check size={15}/>:<ArrowUp size={15}/>}{row.mine?l('已支持','Voted','已支持'):l('支持','Vote','支持')} · {row.votes}
        </button></div>)}
    </form>
  </Sheet>;
}

// Both surfaces count only opt-in, visible recruitment. No private seats.
export function useGameActivity(){
  const {user,api}=useHub();
  const [active,show]=useState<Activity>();
  useEffect(()=>{
    show(undefined);
    if(!user)return;
    let live=true,pending=false;
    const load=async()=>{
      if(document.hidden||pending)return;
      pending=true;
      try{const data=await api<Activity>('/games/active');if(live)show(data);}
      catch{if(live)show(undefined);}
      finally{pending=false;}
    };
    void load();
    const timer=window.setInterval(load,20000);
    document.addEventListener('visibilitychange',load);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);};
  },[api,user?.id]);
  return active;
}

export function GameDirectory(){
  const {go,api,front,language,l,member,library}=useHub();
  const [counts,setCounts]=useState<Counts>([]);
  const active=useGameActivity();
  const saved=history.state?.catalog;
  const [search,setSearch]=useState<string>(saved?.search||''),[platform,pick]=useState<string>(saved?.platform||'');
  const [type,select]=useState<string>(saved?.type||''),[asking,ask]=useState(false);
  function visit(page:'game'|'library',id=''){
    history.replaceState({...history.state,catalog:{search,platform,type}},'');
    go(page,id);
  }
  const ordered=useOrderedGames();
  useEffect(()=>{
    let live=true;
    void api<{counts:Counts}>('/forum/counts').then(r=>{if(live)setCounts(r.counts);}).catch(()=>{});
    return ()=>{live=false;};
  },[api,front]);
  const filters=[['',l('全部','All','全部')],['pc','PC'],['phone',l('手游','Mobile','手遊')],['console',l('主机','Console','主機')]];
  const styles=[['',l('所有玩法','All genres','所有玩法')],['射击',l('射击','Shooter','射擊')],['竞技',l('竞技','Competitive','競技')],
    ['合作',l('合作','Co-op','合作')],['生存',l('生存','Survival','生存')],['冒险',l('冒险','Adventure','冒險')],['动作',l('动作','Action','動作')],
    ['策略',l('策略','Strategy','策略')],['模拟',l('模拟','Simulation','模擬')],['派对',l('派对','Party','派對')],['MOBA','MOBA']];
  const found=ordered.filter(g=>gameMatches(g,search)&&(!platform||g.platform.some(p=>platform==='console'?!['pc','phone'].includes(p):p===platform))
    &&(!type||g.tags.includes(type)||g.genre===type));
  return <div className="main-column directory">
    <div className="page-title">
      <h1>{l('游戏分区','Game hubs','遊戲分區')}</h1>
      <button className="btn soft" onClick={()=>member(()=>visit('library'))}>
        <Library size={16}/>{l('我的游戏库','My games','我的遊戲庫')}</button>
    </div>
    <div className="directory-tools">
      <label className="search-input"><Search size={18}/><input type="search" value={search}
        onChange={e=>setSearch(e.target.value)} placeholder={l('搜索游戏名、拼音、简称','Title, genre or abbreviation','搜尋遊戲名稱、拼音、簡稱')}/></label>
      <div className="catalog-filter">
        <div>{filters.map(([key,name])=><button key={key} aria-pressed={key===platform} onClick={()=>pick(key)}>{name}</button>)}</div>
        <select aria-label={l('游戏类型','Genre','遊戲類型')} value={type} onChange={e=>select(e.target.value)}>
          {styles.map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
      </div>
    </div>
    <div className="directory-summary">
      <span><Gamepad2 size={16}/>{found.length} {l('款游戏','games','款遊戲')}</span>
      <button className="text-link" onClick={()=>member(()=>ask(true))}><Plus size={14}/>{l('提名与投票','Suggest & vote','提名與投票')}</button>
    </div>
    {!!found.length?<div className="catalog">{found.map(g=>{
      const duos=active?.duos.find(x=>x.game===g.id)?.n||0;
      const posts=counts.filter(row=>gameFor(row.game)?.id===g.id).reduce((n,r)=>n+r.n,0);
      const squads=active?.squads.find(x=>x.game===g.id)?.n||0;
      return <button key={g.id} className="pane game-card" onClick={()=>visit('game',g.id)}>
        <span className="cover"><GameIcon game={g}/>
          {library.some(item=>gameFor(item.gameId)?.id===g.id)&&<span className="saved-flag"><Check size={16}/></span>}
        </span>
        <strong>{gameTitle(g,language)}</strong>
        {(duos>0||squads>0)&&<small className="game-live">
          {duos>0&&<span><Radio size={13}/>{duos} {l('人找双排','duo','人找雙排')}</span>}
          {squads>0&&<span><UsersRound size={13}/>{squads} {l('队招募','squads','隊招募')}</span>}</small>}
        <span><span>{genreLabel(g,language)}{posts>0?' · '+posts+' '+l('帖','posts','帖'):''}</span><ChevronRight size={15}/></span>
      </button>;
    })}</div>:<Blank action={<button className="btn soft" onClick={()=>{select('');pick('');setSearch('');}}>
      {l('显示全部游戏','Show all games','顯示全部遊戲')}</button>}>{l('没有找到相关游戏。','No matching games.','找不到相關遊戲。')}</Blank>}
    {asking&&<Requests initial={search.trim().slice(0,48)} close={()=>ask(false)}/>}
  </div>;
}
