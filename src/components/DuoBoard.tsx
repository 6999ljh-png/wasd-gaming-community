import {RuleFields,RuleText} from './GameRules';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowRight,ArrowUpRight,ChartNoAxesColumn,ChevronDown,Coffee,Gamepad2,Globe2,LayoutGrid,
  LockKeyhole,MessageSquareText,Mic,MicOff,Plus,Radio,RefreshCw,SearchX,ShieldCheck,Swords,UsersRound,Zap} from 'lucide-react';
import {useCommunity} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {useHub} from '../contexts/HubContext';
import {useLanguage} from '../contexts/LanguageContext';
import type {Options} from '../hooks/useDuo';
import {CommunityError} from '../utils/communityApi';
import {rankName,rankScale,searchOptions} from '../utils/duoRank';
import {readPrefs,regions,type Region} from '../utils/duoPrefs';
import {gameFor,games,gameTitle} from '../utils/games';
import {useDuoLabels} from './MatchOptions';
import {Voice} from './Party';
import {Sheet,Spinner} from './Surface';
import {GameIcon} from './ui/portrait';
import '../styles/board.css';

type Listing=Options&{id:string};
type Page={listings:Listing[];more:boolean};
type Filters={game:string;mode:Options['mode']|'';region:Region;mic:'on'|'off'|''};
const all:Filters={game:'',mode:'',region:'any',mic:''};

function useBoard(filters:Filters){
  const {user,api,modal}=useHub();
  const {chatWith}=useCommunity();
  const [page,setPage]=useState<Page>();
  const [failed,setFailed]=useState(false);
  const [loading,setLoading]=useState(false);
  const [revision,bump]=useState(0);
  const {game,mode,region,mic}=filters;
  const search=new URLSearchParams();
  if(game)search.set('game',game);
  if(mode)search.set('mode',mode);
  if(region!=='any')search.set('region',region);
  if(mic)search.set('mic',mic);
  const query=search.toString();
  const enabled=!!user&&!modal&&!chatWith;
  useEffect(()=>{
    setPage(undefined);setFailed(false);
  },[query,user?.id]);
  useEffect(()=>{
    if(!enabled)return;
    let active=true,busy=false;
    async function load(){
      if(busy||document.hidden||!active)return;
      busy=true;
      setLoading(true);
      try{
        const result=await api<Page>('/match/board'+(query?'?'+query:''));
        if(active){setPage(result);setFailed(false);}
      }catch{
        if(active){setFailed(true);setPage(undefined);}
      }finally{busy=false;if(active)setLoading(false);}
    }
    // No global player stream. Only refresh the open, visible board.
    void load();
    const timer=window.setInterval(load,10000);
    document.addEventListener('visibilitychange',load);
    window.addEventListener('online',load);
    return ()=>{
      active=false;window.clearInterval(timer);
      document.removeEventListener('visibilitychange',load);
      window.removeEventListener('online',load);
    };
  },[api,enabled,query,revision]);
  return {page,failed,loading,refresh:()=>bump(n=>n+1)};
}

function BoardFilters({value,onChange}:{value:Filters;onChange:(value:Filters)=>void}){
  const {names,l}=useDuoLabels();
  const {language,t}=useLanguage();
  const strip=useRef<HTMLDivElement>(null);
  const [expanded,expand]=useState(false);
  const [overflow,setOverflow]=useState(false);
  useLayoutEffect(()=>{
    const row=strip.current;
    if(!row||expanded)return;
    const align=()=>{
      const chosen=row.querySelector<HTMLButtonElement>('[aria-pressed=true]');
      const width=row.parentElement?.clientWidth||row.clientWidth;
      const total=Array.from(row.children).reduce((sum,item)=>sum+item.getBoundingClientRect().width+8,-8);
      setOverflow(total>width);
      if(!chosen)return;
      if(chosen.offsetLeft<row.scrollLeft+16||chosen.offsetLeft+chosen.offsetWidth>row.scrollLeft+row.clientWidth-16){
        row.scrollLeft=chosen.offsetLeft-(row.clientWidth-chosen.offsetWidth)/2;
      }
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(row);
    return ()=>observer.disconnect();
  },[value.game,language,expanded]);
  const pick=(game:string)=>{onChange({...value,game});expand(false);};
  const disclose=expanded?l('收起游戏列表','Collapse games','收起遊戲列表'):l('展开全部游戏','Show all games','展開所有遊戲');
  return <div className="board-filters">
    <div className={'board-picker'+(expanded?' expanded':'')}>
      <div ref={strip} id="board-games" className="board-games" role="group" aria-label={l('筛选游戏','Filter by game','篩選遊戲')}>
        <button aria-pressed={!value.game} onClick={()=>pick('')}><LayoutGrid size={17}/>{l('全部','All')}</button>
        {games.map(g=><button key={g.id} aria-pressed={value.game===g.id} onClick={()=>pick(g.id)}>
          <GameIcon game={g}/>{gameTitle(g,language)}
        </button>)}
      </div>
      {overflow&&<button className="board-expand" aria-expanded={expanded} aria-controls="board-games"
        aria-label={disclose} title={disclose} onClick={()=>expand(!expanded)}><ChevronDown size={18}/></button>}
    </div>
    <div className="board-selects">
      <label><select aria-label={l('筛选模式','Filter by mode','篩選模式')} value={value.mode}
        onChange={e=>onChange({...value,mode:e.target.value as Filters['mode']})}>
        <option value="">{l('全部模式','All modes','所有模式')}</option>
        <option value="casual">{t('duo.casual')}</option><option value="competitive">{t('duo.competitive')}</option>
      </select><ChevronDown size={15}/></label>
      <label><select aria-label={l('筛选区服','Filter by server','篩選區服')} value={value.region}
        onChange={e=>onChange({...value,region:e.target.value as Region})}>
        {regions.map(r=><option key={r} value={r}>{r==='any'?l('全部区服','All servers','所有區服'):names[r]}</option>)}
      </select><ChevronDown size={15}/></label>
      <label><select aria-label={l('对方开麦','Teammate voice','對方開麥')} value={value.mic}
        onChange={e=>onChange({...value,mic:e.target.value as Filters['mic']})}>
        <option value="">{l('语音不限','Any voice','語音不限')}</option>
        <option value="on">{l('可开麦','On mic','可開麥')}</option>
        <option value="off">{l('不开麦','No mic','不開麥')}</option>
      </select><ChevronDown size={15}/></label>
    </div>
  </div>;
}

function Details({entry}:{entry:Listing}){
  const {l,names,skills}=useDuoLabels();
  const {t,language}=useLanguage();
  const {game,mode,skill,region,sameMic,mic}=entry;
  const Icon=mode==='competitive'?Swords:Coffee;
  const Audio=mic?Mic:MicOff;
  return <>
    <div className="board-game">
      <GameIcon game={gameFor(game)!}/>
      <div><strong>{gameTitle(gameFor(game)!,language)}</strong><small><Globe2 size={13}/>{region==='any'?l('区服不限','Any server','不限區服'):names[region]}</small></div>
      <span className={'board-mode '+mode}><Icon size={14}/>{t('duo.'+mode)}</span>
    </div>
    <RuleText game={entry.game} rules={entry.rules}/>
    <div className="board-specs">
      <span><Audio size={15}/>{sameMic?
        mic?l('只找能开麦的','Mic required','只找能開麥的'):l('只找不开麦的','No voice chat','只找不開麥的'):
        mic?l('可开麦','On mic','可開麥'):l('不开麦','No mic','不開麥')}</span>
      {entry.sameRank&&<span>{l('仅同段位','Same rank only','僅同段位')}</span>}
      {(!entry.sameRank||!!skill)&&<span><ChartNoAxesColumn size={15}/>{skill?skills[skill]:l('水平不限','Any skill','程度不限')}</span>}
    </div>
  </>;
}

function JoinListing({entry,server,unavailable,close,reload}:{
  entry:Listing;server:Region;unavailable:boolean;close:()=>void;reload:()=>void;
}){
  const {api,user,errorText,language}=useHub();
  const {refreshParty}=useCommunity();
  const {active,outgoing,showInvites,showMatch,current,invitations,ranks}=useTeam();
  const [temporary,setTemporary]=useState<string>();
  const rank=temporary??ranks.value(entry.game);
  const needsRank=!!entry.sameRank&&(!rank||!ranks.loaded||ranks.writing===entry.game);
  const {l,skills,names}=useDuoLabels();
  const [options,change]=useState(()=>{
    const prefs=readPrefs(user!.id,entry.game);
    const region=entry.region!=='any'?entry.region:server!=='any'?server:prefs.region;
    const rules={...entry.rules};
    delete rules.lane;
    return {...prefs,region,game:entry.game,mode:entry.mode,rules};
  });
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [expired,setExpired]=useState(false);
  const gone=expired||unavailable;
  const wrongMic=options.mic!==entry.mic&&(entry.sameMic||options.sameMic);
  const wrongSkill=!!options.skill&&!!entry.skill&&entry.skill!==options.skill;
  async function join(){
    if(gone||wrongMic||wrongSkill||needsRank||pending||active||outgoing)return;
    setPending(true);setError('');
    try{
      const {ticketId}=await api<{ticketId:string}>('/match/board/join',{
        ...searchOptions({...options,sameRank:false},entry.sameRank?rank:'',true),listingId:entry.id
      });
      close();
      showMatch(ticketId);
    }catch(err){
      const code=err instanceof CommunityError?err.status:0;
      if(code===409){setExpired(true);reload();}
      else setError(code===429?l('操作过快，请稍后再试。','Please wait before trying again.','操作過快，請稍後再試。'):errorText);
    }finally{
      refreshParty();
      setPending(false);
    }
  }
  return <Sheet title={l('加入双排','Join duo','加入雙排')} onClose={()=>{if(!pending)close();}} className="board-join">
    <div className="pane board-preview"><Details entry={entry}/></div>
    {!pending&&(active||outgoing)?<>
      <p>{active?l('你已有进行中的双排。','You have an active duo.','你已有進行中的雙排。'):
        l('先撤回已发送的好友邀请，才能加入其他双排。','Cancel your sent invite before joining a duo.','先撤回已發送的好友邀請，才能加入其他雙排。')}</p>
      <button className="btn solid" onClick={()=>{close();if(active)showMatch(current?.ticketId);else showInvites();}}>
        {active?l('返回双排','Return to duo','返回雙排'):l('查看邀请','View invite','查看邀請')}
      </button>
    </>:!pending&&gone?<>
      <p role="status">{entry.sameRank&&expired?l('招募已结束或段位不符，看看其他队友吧。','This spot closed or your ranks differ. Try another duo.','招募已結束或段位不符，看看其他隊友吧。'):l('这条招募已结束，看看其他队友吧。','This spot is no longer open. Try another duo.','這條招募已結束，看看其他隊友吧。')}</p>
      <button className="btn soft" onClick={()=>{close();reload();}}>{l('返回大厅','Back to lobby','返回大廳')}</button>
    </>:<>
      <fieldset disabled={pending} className="board-local">
        <legend>{l('我的本局设置','For this duo','我的本局設定')}</legend>
        <div>
          <label>{l('游戏区服','Server','遊戲區服')}
            <select className="field" value={options.region} disabled={entry.region!=='any'}
              onChange={e=>change({...options,region:e.target.value as Region})}>
              {regions.map(r=><option key={r} value={r}>{names[r]}</option>)}
            </select>
          </label>
          <label>{l('我的熟练度','My skill','我的熟練度')}
            <select className="field" value={options.skill} onChange={e=>change({...options,skill:+e.target.value})}>
              {skills.map((s,i)=><option key={i} value={i}>{s}</option>)}
            </select>
          </label>
        </div>
        {entry.sameRank&&<label>{l('本局段位','Rank for this duo','本局段位')}
          <select className="field" value={rank} disabled={!ranks.loaded||!!ranks.writing} onChange={e=>setTemporary(e.target.value)}>
            <option value="">{l('请选择段位','Select a rank','請選擇段位')}</option>
            {rankScale(entry.game).map(code=><option key={code} value={code}>{rankName(entry.game,code,language)}</option>)}
          </select>
        </label>}
        <RuleFields omitRank game={entry.game} rules={options.rules} change={rules=>change({...options,rules})}/>
        <Voice mic={options.mic} onChange={mic=>change({...options,mic})}/>
        {!entry.sameMic&&options.mic!==entry.mic&&<label className="board-strict">
          <input type="checkbox" checked={options.sameMic} onChange={e=>change({...options,sameMic:e.target.checked})}/>
          {l('本局只匹配相同开麦偏好','Require matching voice settings','本局只配對相同開麥偏好')}
        </label>}
      </fieldset>
      {(wrongMic||wrongSkill)?<p className="form-error" role="status">{wrongMic?
        entry.sameMic?entry.mic?l('对方只找能开麦的队友。','This teammate requires voice chat.','對方只找能開麥的隊友。'):
          l('对方只找不开麦的队友。','This teammate plays without voice.','對方只找不開麥的隊友。'):
          l('双方开麦偏好不同，请检查本局设置。','Your voice preferences differ. Check this duo’s settings.','雙方開麥偏好不同，請檢查本局設定。'):
        l('双方熟练度不同，暂时无法直接加入。','Skill levels differ. Direct join is unavailable.','雙方熟練度不同，暫時無法直接加入。')}</p>:
      <p className="board-hint"><ShieldCheck size={16}/>{l('双方准备后才会分享游戏 ID，本局设置不会更改匹配偏好。','Game IDs stay hidden until both are ready. Saved preferences won’t change.','雙方準備後才會分享遊戲 ID，本局設定不會更改配對偏好。')}</p>}
      {!!invitations.length&&<small>{l('加入后将清空收到的其他双排邀请。','Joining dismisses received invites.','加入後將清空收到的其他雙排邀請。')}</small>}
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="btn soft" disabled={pending} onClick={close}>{l('取消','Cancel')}</button>
        <button className="btn solid" disabled={pending||wrongMic||wrongSkill||needsRank} onClick={join}>
          {pending?<Spinner/>:<UsersRound size={17}/>}{l('确认加入','Confirm join','確認加入')}
        </button>
      </div>
    </>}
  </Sheet>;
}

export function DuoBoard(){
  const {squad}=useCommunity();
  const {user,open,go,id,l,modal}=useHub();
  const {duo,recruit,active,current,outgoing,showInvites,showMatch,target,setTarget}=useTeam();
  const [filters,setFilters]=useState<Filters>(()=>({...all,game:gameFor(id)?.id||''}));
  const {page,failed,loading,refresh}=useBoard(filters);
  const [entry,select]=useState<Listing>();
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const filtered=!!(filters.game||filters.mode||filters.mic||filters.region!=='any');
  const items=page?.listings||[];
  useEffect(()=>{
    if(!page||target?.page!=='lobby')return;
    setTarget(undefined);
    const chosen=page.listings.find(item=>item.id===target.id&&item.game===target.game);
    if(chosen)select(chosen);
  },[target,setTarget,page]);
  const listed=duo.match.status==='searching'&&duo.match.listed;
  const idle=!active&&!outgoing&&!squad;
  const launch=()=>recruit({
    ...(filters.game&&{game:filters.game}),...(filters.mode&&{mode:filters.mode}),
    ...(filters.region!=='any'&&{region:filters.region}),
  });
  const returnLabel=squad?l('返回小队','My squad','返回小隊'):active?l('返回双排','Return to duo','返回雙排'):l('查看邀请','View invite','查看邀請');
  const back=()=>squad?go('squads'):active?showMatch(current?.ticketId):showInvites();
  const label=l('刷新招募','Refresh listings','重新整理招募');
  return <div className="board-page">
    <div className="page-title">
      <div>
        <h1>{l('组队大厅','Duo lobby','組隊大廳')}</h1>
        <button className="more" onClick={()=>go('forum','team')}>
          <MessageSquareText size={15}/>{l('找搭子帖','Team-up posts','找隊友貼文')}<ArrowUpRight size={14}/>
        </button>
      </div>
      {user&&(!idle?<button className="btn solid" onClick={back}><Gamepad2 size={17}/>{returnLabel}</button>:
        !muted&&<button className="btn solid board-create" onClick={launch}><Plus size={18}/>{l('发布招募','Post a duo','發布招募')}</button>)}
    </div>
    <nav className="squad-tabs">
      <button aria-current="page"><UsersRound size={16}/>{l('双排','Duos','雙排')}</button>
      <button onClick={()=>go('squads',filters.game)}><Gamepad2 size={16}/>{l('多人组队','Squads','多人組隊')}<small>2–5</small></button>
    </nav>
    {!user?<section className="pane board-blank">
      <div className="board-beacon"><LockKeyhole size={27}/></div>
      <h2>{l('登录后查看招募','Sign in to see open duos','登入後查看招募')}</h2>
      <p>{l('按游戏、区服和开麦偏好找队友，也可以匿名发布自己的招募。','Find a teammate by game, server and voice, or list a duo anonymously.','按遊戲、區服和開麥偏好找隊友，也可以匿名發布自己的招募。')}</p>
      <button className="btn solid" onClick={()=>open('auth')}>{l('登录 / 注册','Sign in / join','登入 / 註冊')}<ArrowRight size={16}/></button>
    </section>:<>
      {active&&duo.match.status==='searching'&&<button className="board-own" onClick={back}>
        <Radio size={17}/>{listed?l('你的招募正在展示，匹配成功后自动撤下。','Your listing will close when matched.','你的招募正在展示，配對成功後自動撤下。'):
          l('你正在排队，未在大厅展示。','You’re searching without a listing.','你正在排隊，未在大廳展示。')}<ArrowRight size={16}/>
      </button>}
      <BoardFilters value={filters} onChange={setFilters}/>
      <div className="board-results">
        <div className="board-bar">
          <h2><Radio size={19}/>{l('正在招募','Open duos','招募中')}{page&&<small>{items.length}{page.more?' +':''}</small>}</h2>
          <button className="more" aria-label={label} title={label} onClick={refresh} disabled={loading}>
            {!failed&&<span>{l('每 10 秒更新','Updates every 10s','每 10 秒更新')}</span>}
            <RefreshCw size={16} className={loading?'animate-spin':''}/>
          </button>
        </div>
        {failed?<section className="pane board-blank">
          <RefreshCw size={28}/><p role="alert">{l('暂时无法加载招募。','Could not load open duos.','暫時無法載入招募。')}</p>
          <button className="btn soft" onClick={refresh} disabled={loading}>{l('重试','Retry','重試')}</button>
        </section>:!page?<div className="board-spinner"><Spinner/></div>:
          items.length?<div className="board-grid">
            {items.map(item=><article key={item.id} className="pane board-card">
              <Details entry={item}/>
              <div className="board-action">
                <span><i/>{l('还差 1 人','1 spot open','還差 1 人')}</span>
                <button className="btn" onClick={()=>idle?select(item):back()}>
                  {idle?l('加入双排','Join duo','加入雙排'):returnLabel}<ArrowRight size={15}/>
                </button>
              </div>
            </article>)}
          </div>:<section className="pane board-blank">
            <div className="board-beacon">{filtered?<SearchX size={28}/>:<Gamepad2 size={32}/>}</div>
            <h2>{filtered?l('没有符合条件的招募','No matching duos','沒有符合條件的招募'):
              active?l('暂时没有其他招募','No other open duos','暫時沒有其他招募'):l('暂时没有招募','No open duos yet','暫時沒有招募')}</h2>
            <p>{filtered?l('试试其他游戏、区服或开麦偏好。','Try a different game, server or voice setting.','試試其他遊戲、區服或開麥偏好。'):
              active?l('队伍有新进展时，底部会提醒你。','Watch the duo bar for updates.','隊伍有新進展時，底部會提醒你。'):
              !idle||muted?l('稍后再来看看，或浏览找搭子帖。','Check back later or browse team-up posts.','稍後再來看看，或瀏覽找隊友貼文。'):
              l('发布招募后也会继续随机匹配。只想排队，可以直接开始双排。','Post a duo while searching or join the queue without listing.','發布招募的同時也會隨機配對，也可以只排隊。')}</p>
            {filtered?<button className="btn soft" onClick={()=>setFilters(all)}>{l('重置筛选','Clear filters','重設篩選')}</button>:
              idle?<button className="btn soft" onClick={()=>open('match',filters.game)}><Zap size={16}/>{l('随机双排','Random duo','隨機雙排')}</button>:
              <button className="btn soft" onClick={back}>{returnLabel}</button>}
          </section>}
        {page?.more&&<p className="board-note">{l('优先显示等待最久的 36 条招募，可筛选查看更多。','Showing the first 36 in line. Filter to narrow the list.','優先顯示等候最久的 36 條招募，可篩選查看更多。')}</p>}
      </div>
      <p className="board-note"><ShieldCheck size={16}/>{l('仅展示主动发布的招募。配对前不显示昵称、头像或游戏 ID。','Only voluntary listings appear here. Names, avatars and game IDs are hidden before pairing.','只展示主動發布的招募。配對前不顯示暱稱、頭像或遊戲 ID。')}</p>
      {entry&&!modal&&<JoinListing key={entry.id} entry={entry} server={filters.region} reload={refresh} close={()=>select(undefined)}
        unavailable={!!page&&!items.some(row=>row.id===entry.id)}/>}
    </>}
  </div>;
}
