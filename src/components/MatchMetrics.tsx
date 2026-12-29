import {useEffect,useState} from 'react';
import {ChartNoAxesCombined} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {gameFor,gameTitle} from '../utils/games';
import {Panel,Spinner} from './Surface';

type Totals={attempts:number;matched:number;ready:number;exits:number;multi:number;watches:number;waitMs:number|null};
type Report={days:number;now:number;watching:number;summary:Totals;games:(Totals&{game:string})[]};
const ratio=(count:number,total:number)=>total?(100*count/total).toFixed(1).replace(/\.0$/,'')+'%':'—';

export function MatchMetrics({updated,lock}:{updated:number;lock:()=>void}){
  const {api,l,language,errorText}=useHub();
  const [days,range]=useState(7);
  const [retry,refresh]=useState(0);
  const [data,set]=useState<Report>();
  const [failed,fail]=useState(false);
  useEffect(()=>{
    let current=true;
    set(undefined);fail(false);
    api<Report>('/admin/matching?days='+days).then(result=>{if(current)set(result);}).catch(e=>{
      if(!current)return;
      if(e instanceof CommunityError&&e.status===403)lock();
      else fail(true);
    });
    return ()=>{current=false;};
  },[updated,retry,days,api,lock]);
  const wait=(v:number|null)=>v===null?'—':(v/1000).toFixed(1)+l(' 秒',' s',' 秒');
  const s=data?.summary;
  const labels=[l('匹配成功率','Match rate','配對成功率'),l('平均等待','Avg. wait','平均等待'),l('等待中退出','Left waiting','等待中退出'),l('双方准备率','Both ready','雙方準備率')];
  return <Panel className="ops-card match-metrics">
    <div className="metric-head">
      <h2><ChartNoAxesCombined size={18}/>{l('随机匹配统计','Random matching','隨機配對統計')}</h2>
      <div>{[1,7].map(n=><button key={n} type="button" aria-pressed={days===n} onClick={()=>range(n)}>
        {n===1?l('近 24 小时','24 hours','近 24 小時'):l('近 7 天','7 days','近 7 天')}</button>)}</div>
    </div>
    {failed?<p role="alert">{errorText} <button className="text-link" onClick={()=>refresh(n=>n+1)}>{l('重试','Retry','重試')}</button></p>:
      !s||!data?<Spinner/>:<>
      <div className="ops-grid">
        <div><small>{labels[0]}</small><strong>{ratio(s.matched,s.attempts)}</strong><small>{s.matched} / {s.attempts}</small></div>
        <div><small>{labels[1]}</small><strong>{wait(s.waitMs)}</strong><small>{l('仅成功匹配','Matched only','僅成功配對')}</small></div>
        <div><small>{labels[2]}</small><strong>{s.exits}</strong><small>{ratio(s.exits,s.attempts)}</small></div>
        <div><small>{labels[3]}</small><strong>{ratio(s.ready,s.matched)}</strong><small>{s.ready} / {s.matched}</small></div>
      </div>
      <p>{l('排队','Searches','排隊')} {s.attempts} · {l('随缘匹配','Flexible','隨緣配對')} {s.multi} · {l('使用提醒','Used alerts','使用提醒')} {s.watches} · {l('当前等提醒','Waiting for alerts now','目前等提醒')} {data.watching}</p>
      {!!data.games.length&&<details>
        <summary>{l('按首选游戏查看','By first choice','按首選遊戲檢視')}</summary>
        <div className="metric-scroll"><table>
          <thead><tr><th>{l('游戏','Game','遊戲')}</th><th>{l('排队','Searches','排隊')}</th>{labels.map(x=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{data.games.map(g=><tr key={g.game}>
            <th>{gameFor(g.game)?gameTitle(gameFor(g.game)!,language):g.game}</th><td>{g.attempts}</td>
            <td>{ratio(g.matched,g.attempts)}</td><td>{wait(g.waitMs)}</td><td>{g.exits}</td><td>{ratio(g.ready,g.matched)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      <p>{l('每人每次排队计一次，按开始时间和首选游戏归类。成功指进入双排房间，等待时长扣除暂停时间。退出含配对前取消和超时，准备率以成功匹配为分母。',
        'Each search counts once by start time and first game. Matches count room entry. Wait excludes pauses. Exits include cancellations and timeouts before a match. Ready rate uses matched searches.',
        '每人每次排隊計一次，按開始時間和首選遊戲歸類。成功指進入雙排房間，等待時間扣除暫停時間。退出含配對前取消和逾時，準備率以成功配對為分母。')}</p>
    </>}
  </Panel>;
}
