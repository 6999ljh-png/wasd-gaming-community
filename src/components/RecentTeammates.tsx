import {TeammateFeedback,type Feedback} from './TeammateFeedback';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ChevronDown,Gamepad2,History,LockKeyhole,MessageCircle,Search,Trash2,UserCheck,X,Zap} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useTeam} from '../contexts/DuoContext';
import {useCommunity} from '../contexts/CommunityContext';
import {useLanguage} from '../contexts/LanguageContext';
import type {Options} from '../hooks/useDuo';
import {readPrefs} from '../utils/duoPrefs';
import {gameFor,games,gameTitle,timeAgo} from '../utils/games';
import {AddFriendButton} from './AddFriendDialog';
import {useDuoLabels} from './MatchOptions';
import {GameIcon,Portrait} from './ui/portrait';
import {Blank,Sheet,Spinner} from './Surface';
import '../styles/recent.css';

export type Teammate=Feedback&Pick<Options,'game'|'mode'|'region'>&{
  avatar:string;
};
type HistoryPage={now:number;teammates:Teammate[]};

function TeammateCard({item,offset,forget,reload}:{item:Teammate;offset:number;forget:()=>void;reload:()=>void}){
  const {user,go,language}=useHub();
  const {friends,openChat}=useCommunity();
  const {invite,invitations,outgoing,active}=useTeam();
  const {t}=useLanguage();
  const {names,l}=useDuoLabels();
  const {peer,mode,game,region,name,pairedAt}=item;
  const friend=friends.find(f=>f.id===peer);
  const pending=outgoing||invitations.some(i=>i.peer===peer);
  const title=active?l('返回双排','Return to duo','返回雙排'):pending?l('查看邀请','View invite','查看邀請'):
    l('再约一局','Invite again','再約一局');
  const details=gameFor(game);
  if(!details||!user)return null;
  return <article className="pane recent-row">
    <div className="recent-person">
      <button type="button" className="recent-profile" onClick={()=>go('player',peer)}>
        <Portrait size={46} name={name} avatar={item.avatar}/>
        <span><strong>{name}</strong>
          <time dateTime={new Date(pairedAt).toISOString()} title={new Date(pairedAt).toLocaleString(language)}>
            {timeAgo(new Date(pairedAt+offset).toISOString(),language)}
          </time>
        </span>
      </button>
      {friend&&<button className="tool recent-dm" onClick={()=>openChat(peer)} aria-label={t('friends.chat')+' '+name}
        title={t('friends.chat')}><MessageCircle size={18}/></button>}
      <button className="tool recent-forget" onClick={forget} title={l('移除记录','Remove','移除記錄')}
        aria-label={l('移除记录','Remove','移除記錄')+' '+name}><X size={17}/></button>
    </div>
    <div className="recent-details">
      <GameIcon game={details}/>
      <div className="recent-game">
        <strong>{gameTitle(details,language)}</strong>
        <small>{t('duo.'+mode)} · {region==='any'?l('区服不限','Any server','不限區服'):names[region]}</small>
      </div>
      {friend?<button className="btn solid recent-again" type="button" onClick={()=>
          invite(peer,{...readPrefs(user.id,game),game,mode,region})}><Gamepad2 size={17}/>{title}</button>:
        <AddFriendButton userId={peer}/>}
    </div>
    {/* Only feedback is scoped to a round. Keep the row and its controls mounted. */}
    <TeammateFeedback key={pairedAt} item={item} reload={reload}/>
  </article>;
}

// Recent matches are private. Recheck against the server on foreground and
// social changes, and explicitly when a round finishes before a live update.
export function useRecentTeammates(ended?:string|null){
  const {api,user}=useHub();
  const {friends,social,loadFailed}=useCommunity();
  const [data,setData]=useState<{items:Teammate[];offset:number}>();
  const [failed,setFailed]=useState(false);
  const request=useRef(0);
  const enabled=!!user&&social.rememberTeammates;
  const load=useCallback(async()=>{
    const sequence=++request.current;
    try{
      const {teammates,now}=await api<HistoryPage>('/match/recent');
      if(sequence!==request.current)return;
      setData({items:teammates,offset:Date.now()-now});
      setFailed(false);
    }catch{
      if(sequence===request.current){setFailed(true);setData(undefined);}
    }
  },[api]);
  useEffect(()=>{
    if(enabled&&!loadFailed)void load();
    else setData(undefined);
    return ()=>{request.current++;};
  },[friends,enabled,loadFailed,load,ended]);

  function removed(peer?:string){
    ++request.current;
    setData(prior=>prior&&{...prior,items:peer?prior.items.filter(item=>item.peer!==peer):[]});
  }
  return {data:enabled&&!loadFailed?data:undefined,enabled,failed,load,removed};
}

export function RecentTeammates(){
  const {l,api,open,go,language,notify,errorText}=useHub();
  const {duo}=useTeam();
  const {friends,loading,refresh,loadFailed}=useCommunity();
  const {data,enabled,failed,load,removed}=useRecentTeammates();
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const [selected,select]=useState<Teammate|'all'>();
  const [busy,setBusy]=useState(false);
  const [writeError,showError]=useState(false);
  useEffect(()=>{
    if(!enabled||data?.items.length===0){
      select(undefined);setFilter('');setQuery('');
    }else if(data&&selected&&selected!=='all'&&!data.items.some(i=>i.peer===selected.peer)){
      select(undefined);
    }
  },[data,enabled,selected]);

  async function forget(){
    if(!selected||busy)return;
    setBusy(true);showError(false);
    try{
      const all=selected==='all';
      await api('/match/recent'+(all?'':'/'+selected.peer),undefined,'DELETE');
      removed(all?undefined:selected.peer);
      // Invalidate the saved shortcut even without a live connection.
      if(duo.match.status==='found')duo.refresh();
      select(undefined);
      if(all){setFilter('');setQuery('');}
      notify(all?l('已清空最近队友','History cleared','已清空最近隊友'):l('已移除记录','Entry removed','已移除記錄'));
    }catch{showError(true);}
    finally{setBusy(false);}
  }
  const title=l('最近队友','Recent teammates','最近隊友');
  if(loading)return <Spinner/>;
  if(loadFailed||failed&&enabled)return <Blank action={<button className="btn soft" onClick={loadFailed?refresh:load}>
    {l('重试','Retry','重試')}</button>}>{l('暂时无法加载最近队友。','Unable to load recent teammates.','暫時無法載入最近隊友。')}</Blank>;
  if(enabled&&!data)return <Spinner/>;
  const items=data?.items||[];
  if(!enabled||!items.length)return <section className="pane recent-empty">
    <div>{enabled?<History size={28}/>:<LockKeyhole size={28}/>}</div>
    <h2>{enabled?l('还没有最近队友','No recent teammates','還沒有最近隊友'):
      l('最近队友记录已关闭','History is off','最近隊友記錄已關閉')}</h2>
    <p>{enabled?l('组队时，双方都勾选记录并准备后，就能在这里找到彼此。记录保留 7 天。',
      'When both players agree and get ready, they appear here for 7 days.',
      '組隊時，雙方都勾選記錄並準備後，就能在這裡找到彼此。記錄保留 7 天。'):
      l('你和队友都不会留下新的组队记录。','Neither player will save new pairings with you.','你和隊友都不會留下新的組隊記錄。')}</p>
    {enabled?<button className="btn solid" onClick={()=>open('match')}><Zap size={17}/>{l('去双排','Find a duo','去雙排')}</button>:
      <button className="btn soft" onClick={()=>go('privacy')}>{l('前往隐私设置','Privacy settings','前往隱私設定')}</button>}
  </section>;
  const choices=games.filter(g=>items.some(i=>i.game===g.id));
  const chosen=choices.some(g=>g.id===filter)?filter:'';
  const search=query.trim().toLocaleLowerCase();
  const shown=items.filter(i=>(!chosen||chosen===i.game)&&i.name.toLocaleLowerCase().includes(search));
  const confirm=(value:Teammate|'all')=>{select(value);showError(false);};
  const all=selected==='all';
  return <section className="recent-area" aria-label={title}>
    <div className="recent-toolbar">
      <div className="recent-summary">
        <span><LockKeyhole size={15}/>{l('仅自己可见 · 近 7 天','Only you · Last 7 days','僅自己可見 · 近 7 天')} · {items.length}/20</span>
        <button className="recent-clear" onClick={()=>confirm('all')}><Trash2 size={15}/>{l('清空','Clear all','清空')}</button>
      </div>
      {(items.length>4||choices.length>1||query)&&<div className="recent-filters">
        <label className="search-input"><Search size={16}/><input type="search" value={query}
          onChange={e=>setQuery(e.target.value)} aria-label={l('搜索队友','Search players','搜尋隊友')}
          placeholder={l('搜索队友','Search','搜尋隊友')}/></label>
        {choices.length>1&&<label className="recent-games">
          <select value={chosen} aria-label={l('筛选游戏','Filter by game','篩選遊戲')} onChange={e=>setFilter(e.target.value)}>
            <option value="">{l('全部游戏','All games','全部遊戲')}</option>
            {choices.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
          </select><ChevronDown size={16}/>
        </label>}
      </div>}
    </div>
    {shown.length?<div className="recent-grid">{shown.map(item=>
      <TeammateCard key={item.peer} reload={load} item={item} offset={data!.offset} forget={()=>confirm(item)}/>
    )}</div>:<Blank action={<button className="btn soft" onClick={()=>{setFilter('');setQuery('');}}>
      {l('重置筛选','Reset filters','重設篩選')}</button>}>{l('没有匹配的队友','No matches','沒有符合的隊友')}</Blank>}
    {shown.some(i=>!friends.some(f=>f.id===i.peer))&&<small className="recent-tip"><UserCheck size={16}/>{l('互加好友后，可以用上次的游戏和区服再约一局。',
      'Become friends to invite them back with the same game and server.',
      '互加好友後，可以用上次的遊戲和區服再約一局。')}</small>}
    {selected&&<Sheet title={all?l('清空最近队友？','Clear recent teammates?','清空最近隊友？'):
      l('移除这条记录？','Remove this entry?','移除這條記錄？')} onClose={()=>{if(!busy)select(undefined);}}>
      <p className="recent-prompt">{!all&&<strong>{selected.name}</strong>}
        {l('移除自己的记录和好评，好友关系和私信不受影响。',
          'Removes your entries and endorsements. Friends and messages stay intact.',
          '移除自己的記錄和好評，好友關係和私訊不受影響。')}</p>
      {writeError&&<p className="form-error" role="alert">{errorText}</p>}
      <div className="form-actions">
        <button className="btn soft" disabled={busy} onClick={()=>select(undefined)}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={busy} onClick={forget}>{all?l('确认清空','Clear all','確認清空'):
          l('确认移除','Remove','確認移除')}</button>
      </div>
    </Sheet>}
  </section>;
}
