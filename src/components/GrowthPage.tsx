import {useEffect,useRef,useState} from 'react';
import {Award,BookMarked,CalendarCheck,CalendarDays,Check,ChevronRight,Flame,Gamepad2,Gift,LockKeyhole,Medal,MessageCircle,PenTool,Rocket,ShieldCheck,Star,ThumbsUp,Trophy,Zap} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useUser} from '../contexts/UserContext';
import {CommunityError} from '../utils/communityApi';
import {Panel,Spinner} from './Surface';
import {Portrait} from './ui/portrait';
import {useTitles} from '../utils/titles';

const badgeIcons={debut:Rocket,curious:Gamepad2,friendly:MessageCircle,popular:ThumbsUp,regular:Flame,veteran:ShieldCheck,active:Medal,writer:PenTool};
const taskIcons={save:BookMarked,reply:MessageCircle,post:PenTool,event:CalendarDays};
type Task=keyof typeof taskIcons;
type Badge=keyof typeof badgeIcons;
type Growth={
  day:number;now:number;resetAt:number;granted:number;level:number;experience:number;next:number;bonus:number;title:Badge|'';
  attendance:{checkin:number;checked:boolean;streak:number;best:number;count:number;days:boolean[]};
  tasks:Array<{id:Task;xp:number;claimed:boolean;ready:boolean}>;
  badges:Array<{id:Badge;value:number;goal:number;unlocked:boolean}>;
};
function progress(value:number,goal:number){
  return <progress max={goal} value={Math.min(value,goal)} aria-label={value+' / '+goal}/>;
}
export function GrowthPage(){
  const {l,api,go,open,refresh,user,notify,errorText}=useHub();
  const {setCurrentUser}=useUser();
  const labels=useTitles();
  const [data,set]=useState<Growth>(),[busy,wait]=useState(''),[error,fail]=useState(false);
  const [attempt,retry]=useState(0),serial=useRef(0);
  const tasks={
    save:l('收藏其他玩家的帖子','Save someone else’s post','收藏其他玩家的貼文'),
    reply:l('评论其他玩家的帖子','Comment on another post','回覆其他玩家的貼文'),
    post:l('发布一篇社区帖子','Publish a post','發佈一篇社群貼文'),
    event:l('加入或创建一场活动','Join or host an event','參加或建立活動')
  };
  const detail={
    debut:l('发布第一篇帖子','Publish a post','發佈第一篇貼文'),curious:l('游戏库收录 3 款游戏','Add 3 games to your library','遊戲庫收錄 3 款遊戲'),
    friendly:l('累计发表 5 条评论','Write 5 comments','累計發表 5 則留言'),popular:l('帖子收到 10 个赞','Receive 10 post likes','貼文收到 10 個讚'),
    regular:l('连续签到 7 天','Check in 7 days in a row','連續簽到 7 天'),veteran:l('累计签到 30 天','Check in on 30 days','累計簽到 30 天'),
    active:l('领取 10 次任务奖励','Claim 10 task rewards','領取 10 次任務獎勵'),writer:l('累计发布 20 篇帖子','Publish 20 posts','累計發表 20 篇貼文')
  };
  useEffect(()=>{
    if(busy)return;
    const ticket=++serial.current;
    let timer:number;
    const load=()=>{
      void api<Growth>('/growth').then(r=>{
        if(ticket!==serial.current)return;
        fail(false);set(r);clearTimeout(timer);
        timer=window.setTimeout(()=>retry(n=>n+1),Math.max(1000,r.resetAt-r.now+100));
      }).catch(()=>{if(ticket===serial.current)fail(true);});
    };
    const refreshVisible=()=>{if(!document.hidden)load();};
    void load();
    document.addEventListener('visibilitychange',refreshVisible);
    return ()=>{++serial.current;clearTimeout(timer);document.removeEventListener('visibilitychange',refreshVisible);};
  },[api,busy,attempt]);
  async function update(action:Task|'checkin'|'title',title?:string){
    if(!data||busy)return;
    wait(action);
    try{
      const next=action==='title'?await api<Growth>('/growth/title',{title},'PUT'):
        await api<Growth>('/growth/claim',{action,day:data.day});
      set(next);fail(false);
      setCurrentUser(prev=>prev&&prev.id===user?.id?{...prev,experience:next.experience,level:next.level,title:next.title}:prev);
      notify(action==='title'?(title?l('称号已佩戴','Title equipped','稱號已佩戴'):l('已摘下称号','Title cleared','已移除稱號')):
        next.granted?'+'+next.granted+' XP':l('进度已同步','Progress synced','進度已同步'));
      void refresh();
    }catch(e){
      notify(e instanceof CommunityError&&e.status===409?l('进度有变化，请重新确认。','Progress changed. Please check again.','進度有變化，請重新確認。'):errorText);
    }finally{wait('');}
  }
  const retryButton=<div role="alert" className="load-error">{errorText}
    <button className="text-link" onClick={()=>retry(n=>n+1)}>{l('重新加载','Retry','重新載入')}</button></div>;
  if(!data)return error?retryButton:<Spinner/>;
  const att=data.attendance,start=data.level===1?0:data.level**2*100;
  const today=l('今日签到','Check in','今日簽到');
  const earned=data.badges.filter(b=>b.unlocked).length;
  return <div className="main-column narrow-page growth">
    <div className="page-title"><h1>{l('成长中心','Progress','成長中心')}</h1>
      <button className="text-link" onClick={()=>go('leaderboard')}><Trophy size={16}/>{l('排行榜','Leaderboard','排行榜')}<ChevronRight size={15}/></button>
    </div>
    {error&&retryButton}
    <div className="growth-pair">
      <Panel className="growth-level">
        <div className="growth-player"><Portrait name={user?.name} avatar={user?.avatar} size={48}/>
          <div><strong>{user?.name}</strong><span>{data.title?<><Award size={15}/>{labels[data.title]}</>:
            l('解锁成就，佩戴专属称号','Unlock a title below','解鎖成就，佩戴專屬稱號')}</span></div></div>
        <div className="between"><b>LV. {data.level}</b><span>{data.experience} / {data.next} XP</span></div>
        {progress(data.experience-start,data.next-start)}
        <p>{l('距离下一级还差 ','Next level in ','距離下一級還差 ')}{data.next-data.experience} XP</p>
        <small>{l('签到与任务累计获得 ','From check-ins and tasks ','簽到與任務累計獲得 ')}{data.bonus} XP</small>
      </Panel>
      <Panel className="growth-check">
        <div className="between"><h2><Flame size={18}/>{l('连续签到','Streak','連續簽到')} {att.streak} {l('天','days','天')}</h2>
          <small>{l('累计 ','Total ','累計 ')}{att.count} {l('天','days','天')}</small></div>
        <div className="attendance">{att.days.map((yes,i)=>{
          const d=new Date((data.day-6+i)*86400000);
          return <span key={i} className={yes?'yes':''}>
            {i===6?l('今天','Today','今天'):(d.getUTCMonth()+1)+'/'+d.getUTCDate()}
            <i>{yes?<Check size={15}/>:i===6?<Gift size={14}/>:null}</i>
          </span>;
        })}</div>
        <button className={'btn '+(att.checked?'soft':'solid')} disabled={!!busy||att.checked} onClick={()=>void update('checkin')}>
          <CalendarCheck size={17}/>{att.checked?l('今天已签到','Checked in','今天已簽到'):today+' +'+att.checkin+' XP'}
        </button>
      </Panel>
    </div>
    <section className="growth-section">
      <div className="between"><h2><Zap size={19}/>{l('每日任务','Daily tasks','每日任務')}</h2>
        <small>{l('北京时间 0 点刷新','Resets at midnight UTC+8','北京時間 0 點更新')}</small></div>
      <div className="task-grid">{data.tasks.map(t=>{
        const Icon=taskIcons[t.id];
        return <Panel key={t.id} className={'task-row'+(t.claimed?' done':'')}>
          <i><Icon size={18}/></i>
          <div><strong>{tasks[t.id]}</strong><small>+{t.xp} XP</small></div>
          <button className={'btn '+(t.ready&&!t.claimed?'solid':'soft')} disabled={!!busy||t.claimed}
            onClick={()=>t.ready?void update(t.id):t.id==='post'?open('submit'):go(t.id==='event'?'events':'forum')}>
            {t.claimed?<><Check size={14}/>{l('已领取','Claimed','已領取')}</>:t.ready?l('领取','Claim','領取'):l('去完成','Go','去完成')}</button>
        </Panel>;
      })}</div>
    </section>
    <section className="growth-section">
      <div className="between"><h2><Medal size={20}/>{l('我的成就','Achievements','我的成就')} · {earned}/{data.badges.length}</h2>
        {data.title&&<button className="text-link" disabled={!!busy} onClick={()=>void update('title','')}>{l('摘下称号','Clear title','移除稱號')}</button>}</div>
      <div className="badge-grid">{data.badges.map(b=>{
        const Icon=badgeIcons[b.id],active=data.title===b.id;
        return <button key={b.id} className={'pane badge-item'+(b.unlocked?' earned':'')}
          aria-pressed={active} disabled={!!busy||!b.unlocked||active} onClick={()=>void update('title',b.id)}>
          <i><Icon size={23}/></i><strong>{labels[b.id]}</strong>
          <small>{detail[b.id]}</small>
          {progress(Math.min(b.value,b.goal),b.goal)}
          <span>{active?<><Check size={15}/>{l('佩戴中','Equipped','佩戴中')}</>:b.unlocked?
            <><Award size={15}/>{l('佩戴称号','Equip','佩戴稱號')}</>:<><LockKeyhole size={13}/>{b.value} / {b.goal}</>}</span>
        </button>;
      })}</div>
    </section>
    <p className="growth-tip">{l('贡献分 × 2，加上每款入库游戏 5 XP，再加签到和任务奖励，构成总经验。只有主动佩戴的称号会展示在个人主页。',
      'XP is twice your community score, plus 5 per library game and your check-in and task rewards. Only your equipped title appears on your profile.',
      '貢獻分 × 2，加上每款入庫遊戲 5 XP，再加簽到與任務獎勵，即為總經驗。只有佩戴的稱號會顯示在個人主頁。')}</p>
  </div>;
}
