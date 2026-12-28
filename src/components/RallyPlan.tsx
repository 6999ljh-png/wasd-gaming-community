import {CalendarDays,Headphones,ShieldCheck,Timer,Users} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useDuoLabels} from './MatchOptions';
import {regions,type Region} from '../utils/duoPrefs';
import {type Plan,type RallyCard,displayTime,localDate} from '../utils/rally';
import {gameFor,gameTitle,maxTeam} from '../utils/games';
import {RuleFields,ruleNames} from './GameRules';
import {GameIcon} from './ui/portrait';
import {useLanguage} from '../contexts/LanguageContext';

export function RallyPlan({game,plan,change}:{game:string;plan:Plan;change:(patch:Partial<Plan>)=>void}){
  const {l}=useHub();
  const {t}=useLanguage();
  const {names}=useDuoLabels();
  const later=plan.starts!==null;
  return <section className="rally-plan">
    <div className="when-bar">
      <button type="button" aria-pressed={!later} onClick={()=>change({starts:null})}><Timer size={16}/>{l('现在开玩','Play now','現在開玩')}</button>
      <button type="button" aria-pressed={later} onClick={()=>{if(!later)change({starts:Math.ceil((Date.now()+3600000)/900000)*900000});}}>
        <CalendarDays size={16}/>{l('预约时间','Schedule','預約時間')}</button>
    </div>
    {later&&<label>{l('开玩时间（本地时间，最多 7 天）','Start in local time, up to 7 days ahead','開玩時間（本地時間，最多 7 天）')}
      <input type="datetime-local" className="field" required min={localDate(Date.now())} max={localDate(Date.now()+604800000)}
        value={plan.starts?localDate(plan.starts):''} onChange={e=>change({starts:Date.parse(e.target.value)||0})}/>
    </label>}
    <div className="plan-basics">
      <label>{l('人数','Size','人數')}<select className="field" value={plan.capacity} onChange={e=>change({capacity:+e.target.value})}>
        {[2,3,4,5].filter(v=>maxTeam(game)>=v).map(v=><option key={v} value={v}>{v}{l(' 人',' players',' 人')}</option>)}</select></label>
      <label>{l('区服','Server','區服')}<select className="field" value={plan.region} onChange={e=>change({region:e.target.value as Region})}>
        {regions.map(k=><option key={k} value={k}>{names[k]}</option>)}</select></label>
      <label>{l('模式','Mode','模式')}<select className="field" value={plan.mode} onChange={e=>change({mode:e.target.value})}>
        {['casual','competitive'].map(k=><option key={k} value={k}>{t('duo.'+k)}</option>)}</select></label>
    </div>
    <RuleFields game={game} rules={plan.rules} inline team change={rules=>change({rules})}/>
    <div className="rally-prefs">
      <button type="button" aria-pressed={plan.requireMic} onClick={()=>change({requireMic:!plan.requireMic,mic:!plan.requireMic})}>
        <Headphones size={16}/>{plan.requireMic?l('全员开麦','Mics required','全員開麥'):l('开麦不限','Mic optional','開麥不限')}</button>
      <button type="button" aria-pressed={plan.approval} onClick={()=>change({approval:!plan.approval})}>
        {plan.approval?<ShieldCheck size={16}/>:<Users size={16}/>}{plan.approval?l('队长审批','Approval','隊長審批'):l('直接加入','Open join','直接加入')}</button>
    </div>
    <small>{later?l('开局前 30 分钟可建队，已留位玩家会收到开队通知。','Open the room 30 min before play. Reserved players will be notified.','開局前 30 分鐘可建隊，留位玩家會收到通知。'):
      l('发布时创建专属小队，玩家从帖子入队。','Publishing opens a squad for this post.','發佈時建立專屬小隊，玩家從貼文入隊。')}
      {l('招募在开玩时间后 2 小时结束。',' Recruitment ends 2 hours after start.','招募在開玩時間後 2 小時結束。')}</small>
  </section>;
}

export function PlanSummary({card}:{card:RallyCard}){
  const {l,language,t}=useLanguage();
  const {names}=useDuoLabels();
  const g=gameFor(card.game);
  if(!g)return null;
  const closed=!card.active||Date.now()>=card.expires;
  const full=card.members>=card.capacity;
  const status=closed?l('招募结束','Closed','招募結束'):full?l('已满员','Full','已滿員'):
    !card.eligible?l('暂不可加入','Unavailable','暫不可加入'):card.launched?l('招募中','Open','招募中'):l('预约中','Booking','預約中');
  const labels=[...(card.region==='any'?[]:[names[card.region]]),t('duo.'+card.mode),...ruleNames(card.rules,language,card.game)];
  return <div className={'plan-summary'+(closed?' ended':'')}>
    <div className="plan-head"><GameIcon game={g}/>
      <div><strong>{gameTitle(g,language)}</strong>
        <span>{labels.join(' · ')}</span></div>
      <b>{status}<br/>{card.members}/{card.capacity}</b>
    </div>
    <div className="plan-foot">
      <span><CalendarDays size={14}/>{displayTime(card.starts,language)}</span>
      <span><Headphones size={14}/>{card.requireMic?l('需要开麦','Mic required','需要開麥'):l('开麦不限','Any mic','開麥不限')}</span>
      <span>{card.approval?l('队长审批','Approval','隊長審批'):l('直接加入','Open join','直接加入')}</span>
    </div>
  </div>;
}
