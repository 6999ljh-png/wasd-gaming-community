import {contentProblem} from './ContentChecks';
import { ReportButton } from './SafetyActions';
import { useState, type FormEvent } from 'react';
import { CalendarDays, Check, ChevronDown, Clock, Plus, Users } from 'lucide-react';
import { useHub, type Activity } from '../contexts/HubContext';
import { gameFor, games, gameTitle } from '../utils/games';
import { CommunityError } from '../utils/communityApi';
import { GamePicker } from './GamePages';
import { Blank, Sheet, Spinner, explicitAction, useMountedRef } from './Surface';
import { Portrait, Sprite } from './ui/portrait';

function useEventLabels() {
  const { l } = useHub();
  const types: Record<string,string> = {
    casual:l('休闲开黑','Game night','休閒組隊'), practice:l('组队训练','Practice','組隊訓練'),
    tournament:l('锦标赛','Tournament','錦標賽'),
  };
  const tabs: Record<string,string> = {
    upcoming:l('即将开始','Upcoming','即將開始'), ongoing:l('进行中','Live','進行中'),
    mine:l('我参加的','Joined','我參加的'), history:l('往期活动','History','過去活動'),
  };
  return { types,tabs };
}

function localDate(value: Date) {
  return new Date(value.getTime()-value.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export function EventDialog() {
  const active=useMountedRef();
  const { l, api, close, go, refresh, errorText, preferred, notify } = useHub();
  const { types } = useEventLabels();
  const [game, setGame] = useState(gameFor(preferred)?.id || games[0].id);
  const [pending, setPending] = useState(false);
  const [error,setError] = useState('');
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate()+1);
  tomorrow.setHours(20,0,0,0);
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const data = new FormData(e.currentTarget);
    const title = String(data.get('title')).trim();
    const date = new Date(String(data.get('start')));
    if (!title || !(date.getTime() > Date.now())) return setError(l('请填写活动名并选择未来时间。','Enter a title and a future date.','請填寫活動名並選擇未來時間。'));
    setPending(true); setError('');
    try {
      const { event } = await api<{event:Activity}>('/events',{
        title, type:data.get('type'), description:String(data.get('description')).trim(), game:gameFor(game)?.title,
        maxParticipants:Number(data.get('size')), startDate:date.toISOString(),
        endDate:new Date(date.getTime()+Number(data.get('hours'))*3600000).toISOString(),
      });
      await refresh();
      if(active.current)go('events',event.id);
      else notify(l('活动已发布','Event published','活動已發佈'));
    } catch(err) { setError(contentProblem(err,l)||errorText); }
    finally { setPending(false); }
  }
  return <Sheet title={l('发起活动','Host an event','發起活動')} onClose={()=>{if(!pending)close();}}>
    <form onSubmit={submit} onKeyDown={explicitAction}>
      <fieldset className="stack" disabled={pending}>
        <label>{l('活动名称','Event name','活動名稱')}<input className="field" required name="title" maxLength={100}
          placeholder={l('例如，周五自定义内战','Friday custom games','例如，週五自訂內戰')}/></label>
        <div className="form-cols">
          <GamePicker game={game} onChange={setGame}/>
          <label>{l('活动类型','Type','活動類型')}<select className="field" name="type">
            {Object.entries(types).map(([id,title]) => <option key={id} value={id}>{title}</option>)}</select>
          </label>
        </div>
        <label>{l('开始时间','Start time','開始時間')}<input className="field" type="datetime-local" name="start" required min={localDate(new Date())} defaultValue={localDate(tomorrow)}/></label>
        <div className="form-cols">
          <label>{l('时长（小时）','Duration (h)','時數（小時）')}<input className="field" type="number" min="0.5" step="0.5" max="24" name="hours" required defaultValue="2"/></label>
          <label>{l('人数上限','Capacity','人數上限')}<input className="field" type="number" min="2" max="128" name="size" required defaultValue="10"/></label>
        </div>
        <label>{l('活动说明','Details','活動說明')}<textarea className="field" name="description" rows={3} maxLength={1000}
          placeholder={l('玩法、集合方式和报名要求','Rules, meeting point and requirements','玩法、集合方式和報名要求')}/></label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button className="btn solid" disabled={pending}>{pending && <Spinner/>}{l('发布活动','Publish event','發佈活動')}</button>
      </fieldset>
    </form>
  </Sheet>;
}

function EventCard({ event }: {event:Activity}) {
  const { id, go, l, user, open, api, byId, language, refresh, notify, errorText } = useHub();
  const { types, tabs } = useEventLabels();
  const [details,show] = useState(id === event.id);
  const [confirm,setConfirm] = useState(false);
  const [pending,setPending] = useState(false);
  const game = gameFor(event.game);
  const host = user?.id === event.creatorId;
  const joined = !!user && event.participants.includes(user.id);
  const full = !!event.maxParticipants && event.participants.length >= event.maxParticipants;
  const active = event.status === 'upcoming';
  const day = new Intl.DateTimeFormat(language,{month:'short',day:'numeric',weekday:'short'});
  const start=new Date(event.startDate), end=event.endDate?new Date(event.endDate):null;
  const date=day.format(start);
  const nextDay=new Date(start);
  nextDay.setDate(start.getDate()+1);
  const endLabel=!end||start.toDateString()===end.toDateString()?'':(
    nextDay.toDateString()===end.toDateString()?l('次日','Next day','次日'):day.format(end))+' ';
  const clock = (value:string) => new Intl.DateTimeFormat(language,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
  async function change(action:'join'|'leave'|'cancel') {
    if (!user) return open('auth');
    if (pending) return;
    setPending(true);
    try {
      await api('/events/' + encodeURIComponent(event.id) + '/' + action,{});
      notify(action === 'join' ? l('报名成功','You’re in','報名成功') : action === 'leave' ? l('已取消报名','You left the event','已取消報名') : l('活动已取消','Event cancelled','活動已取消'));
    } catch (e) {
      notify(e instanceof CommunityError && e.status === 409 ? l('名额或活动状态已变动，列表已刷新。','The event changed. List refreshed.','名額或活動狀態已變動，列表已更新。') : errorText);
    } finally {
      await refresh();
      setPending(false); setConfirm(false);
    }
  }
  return <article className={'pane event-card' + (id === event.id ? ' selected-event' : '')}>
    <div className="event-top">
      <div className="event-poster"><Sprite sheet="stories" index={event.type === 'tournament' ? 3 :
          game?.genre === 'FPS' ? 0 : game?.genre === 'MOBA' ? 2 : 1}/>
        <span>{types[event.type] || event.type}</span>
      </div>
      <div className="event-info">
        <small>{game ? gameTitle(game,language) : event.game} · {tabs[event.status] || (event.status === 'cancelled' ? l('已取消','Cancelled') : l('已结束','Finished','已結束'))}</small>
        <h2><button onClick={() => show(!details)}>{event.title}</button></h2>
        <p><CalendarDays/>{date}<Clock/>{clock(event.startDate)}{event.endDate && ' – ' + endLabel + clock(event.endDate)}</p>
        <p><Users/>{event.participants.length}{event.maxParticipants ? ' / ' + event.maxParticipants : ''} {l('人参加','joined','人參加')}
          {joined && <Check className="joined"/>}</p>
      </div>
    </div>
    {details && <div className="event-description">
      <p>{event.description}</p>
      {event.creator && <button className="author-link" onClick={() => go('player',event.creatorId)}>
        <Portrait name={event.creator.name} avatar={event.creator.avatar} size={28}/>
        {l('发起人','Host','發起人')} · {event.creator.name}</button>}
      <ReportButton kind="event" peer={event.creatorId} target={event.id}/>
      <div className="participants">{event.participants.map(key => {
        const player = byId.get(key);
        return player ? <button key={key} onClick={() => go('player',key)}>
          <Portrait name={player.name} avatar={player.avatar} size={26}/>{player.name}</button> : null;
      })}</div>
    </div>}
    <div className="between event-bottom">
      <button className="more" onClick={() => show(!details)} aria-expanded={details}>
        {details ? l('收起详情','Hide details','收起詳情') : l('查看详情','View details','查看詳情')}<ChevronDown/></button>
      {active && <button className={'btn ' + (joined || full ? 'soft' : 'solid')} disabled={pending || (full && !joined)}
        onClick={() => host ? setConfirm(true) : change(joined ? 'leave' : 'join')}>
        {pending && <Spinner/>}{host ? l('取消活动','Cancel event','取消活動') : joined ? l('取消报名','Leave event','取消報名')
          : full ? l('名额已满','Full','名額已滿') : l('报名参加','Join event','報名參加')}</button>}
    </div>
    {confirm && <Sheet onClose={() => {if(!pending)setConfirm(false);}} title={l('取消这场活动？','Cancel this event?','取消這場活動？')}>
      <p>{event.title}</p>
      <div className="form-actions"><button className="btn soft" disabled={pending} onClick={() => setConfirm(false)}>{l('保留活动','Keep event','保留活動')}</button>
        <button className="btn danger" disabled={pending} onClick={() => change('cancel')}>{l('确认取消','Confirm','確認取消')}</button></div>
    </Sheet>}
  </article>;
}

export function EventsPage() {
  const { id, l, user, open, events, loading } = useHub();
  const { tabs } = useEventLabels();
  const current = events.find(event => event.id === id);
  const [selected,setSelected] = useState('');
  const tab = selected || (!current ? 'upcoming' : tabs[current.status] ? current.status : 'history');
  const rows = events.filter(e => tab === 'mine' ? !!user && e.participants.includes(user.id) :
    tab === 'history' ? ['completed','cancelled'].includes(e.status) : e.status === tab);
  if (tab === 'history') rows.reverse();
  if (current) rows.sort((a,b) => Number(b.id === id)-Number(a.id === id));
  return <div className="main-column narrow-page">
    <div className="page-title">
      <h1>{l('社区活动','Events','社群活動')}</h1>
      <button className="btn solid" onClick={() => open('event')}><Plus size={17}/>{l('发起活动','Host event','發起活動')}</button>
    </div>
    <div className="chips">{Object.entries(tabs).map(([key,title]) =>
      <button key={key} aria-pressed={tab === key} onClick={() => key === 'mine' && !user ? open('auth') : setSelected(key)}>{title}</button>)}</div>
    {loading ? <Spinner/> : !rows.length ? <Blank>{l('这里暂时没有活动。','No events here yet.','這裡暫時沒有活動。')}</Blank>
      : <div className="feed">{rows.map(event => <EventCard event={event} key={event.id}/>)}</div>}
  </div>;
}
