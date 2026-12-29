import {useEffect,useState} from 'react';
import {ChartColumn} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {gameFor,gameTitle} from '../utils/games';
import {Panel,Spinner} from './Surface';

type Totals=Record<'shown'|'open'|'like'|'save'|'share'|'comment'|'hide'|'less'|'match'|'news'|'readNews'|'quick'|'attempts'|'matched'|'ready',number>;
type NewsTotals=Record<'news'|'readNews'|'newsDiscuss'|'newsMatch'|'newsFold'|'newsExpand'|'newsPlan'|'newsRecruit'|'votes'|'replies'|'attempts'|'matched'|'ready',number>;
type NewsStats={total:NewsTotals;layouts:Record<string,NewsTotals>;games:Record<string,NewsTotals>};
type Report={days:number;start:number;now:number;news?:NewsStats;actual:{posts:number;comments:number;authors:number};
  push?:Record<'devices'|'accepted'|'failed'|'retired'|'skipped',number>;
  cache:{feeds:number;channels:{game:string;automatic:boolean;refreshed:number;status:string;retry:number}[]};total:Totals;bySource:Record<string,Totals>;games:(Totals&{game:string})[]};
const rate=(count:number,total:number)=>total?+(100*count/total).toFixed(1)+'%':'—';

export function CommunityMetrics({updated,lock}:{updated:number;lock:()=>void}){
  const {api,l,language,errorText}=useHub();
  const [days,range]=useState(7),[retry,refresh]=useState(0);
  const [data,set]=useState<Report>(),[failed,fail]=useState(false);
  useEffect(()=>{
    let current=true;
    set(undefined);fail(false);
    api<Report>('/admin/community?days='+days).then(result=>{if(current)set(result);}).catch(e=>{
      if(!current)return;
      if(e instanceof CommunityError&&(e.status===403||e.status===401))lock();
      else fail(true);
    });
    return ()=>{current=false;};
  },[updated,retry,days,api,lock]);
  const labels:Record<keyof Totals,string>={
    shown:l('动态曝光','Impressions','動態曝光'),open:l('打开详情','Opened','開啟詳情'),
    like:l('点赞','Likes','按讚'),save:l('收藏','Saves','收藏'),share:l('分享','Shares','分享'),
    comment:l('快捷评论','Quick replies','快速留言'),quick:l('快捷发布','Quick posts','快速發佈'),
    hide:l('隐藏','Hides','隱藏'),less:l('少看','Show less','少看'),
    news:l('资讯曝光','News views','資訊曝光'),readNews:l('查看原文','Source clicks','查看原文'),
    match:l('匹配点击','Match clicks','配對點擊'),attempts:l('实际入队','Queued','實際排隊'),
    matched:l('配到队友','Matched','配到隊友'),ready:l('双方准备','Both ready','雙方準備')
  };
  const sources:Record<string,string>={recommended:l('为你推荐','For you','為你推薦'),following:l('关注','Following','關注'),latest:l('最新','Latest','最新')};
  const statusLabels:Record<string,string>={
    ok:l('更新成功','Updated','更新成功'),pending:l('更新中','Updating','更新中'),
    empty:l('官网未返回内容','Empty response','官網未回傳內容'),
    size:l('超过大小限制','Over size limit','超過大小限制'),
    timeout:l('请求超时','Timed out','請求逾時'),network:l('连接失败','Connection failed','連線失敗'),
    format:l('未识别到公告','No articles found','未辨識到公告'),
    interrupted:l('更新中断','Interrupted','更新中斷')
  };
  function outcome(value:string){
    if(!value)return l('尚未访问','Not requested','尚未瀏覽');
    if(/^http_[1-5][0-9]{2}$/.test(value))return 'HTTP '+value.slice(5);
    return statusLabels[value]||l('无状态记录','No status','無狀態記錄');
  }
  const s=data?.total;
  function breakdown(byGame:boolean){
    if(!data)return null;
    const rows=byGame?data.games.map(row=>{
      const game=gameFor(row.game);
      return {id:row.game,label:game?gameTitle(game,language):l('未指定','No game','未指定'),row};
    }):Object.entries(data.bySource).map(([id,row])=>({id,label:sources[id],row}));
    const names=(Object.keys(labels) as (keyof Totals)[]).filter(key=>byGame||!['attempts','matched','ready'].includes(key));
    if(!rows.length)return null;
    return <details>
      <summary>{byGame?l('按游戏查看','By game','按遊戲檢視'):l('按动态来源查看','By timeline','按動態來源檢視')}</summary>
      <div className="metric-scroll"><table>
        <thead><tr><th>{byGame?l('游戏','Game','遊戲'):l('栏目','Timeline','欄目')}</th>
          {names.map(key=><th key={key}>{labels[key]}</th>)}</tr></thead>
        <tbody>{rows.map(({id,label,row})=><tr key={id}><th scope="row">{label}</th>
          {names.map(key=><td key={key}>{row[key]}</td>)}</tr>)}</tbody>
      </table></div>
    </details>;
  }
  return <Panel className="ops-card community-metrics">
    <div className="metric-head">
      <h2><ChartColumn size={18}/>{l('社区推荐与匹配','Community and matching','社群推薦和配對')}</h2>
      <div>{[1,7].map(n=><button key={n} type="button" aria-pressed={days===n} onClick={()=>range(n)}>
        {n===1?l('24 小时','Last 24h','24 小時'):l('7 天','Last 7d','7 天')}</button>)}</div>
    </div>
    {failed?<p role="alert">{errorText} <button className="text-link" onClick={()=>refresh(n=>n+1)}>{l('重试','Retry','重試')}</button></p>:
      !s||!data?<Spinner/>:<>
      <div className="ops-grid">
        <div><small>{l('全站发帖','All posts','全站發文')}</small><strong>{data.actual.posts}</strong>
          <small>{l('作者','Authors','作者')} {data.actual.authors} · {l('评论','Comments','留言')} {data.actual.comments}</small></div>
        <div><small>{labels.shown}</small><strong>{s.shown}</strong><small>{labels.open} {s.open}</small></div>
        <div><small>{labels.readNews}</small><strong>{s.readNews}</strong><small>{labels.news} {s.news}</small></div>
        <div><small>{l('社区入队匹配率','Queue success','社群排隊配對率')}</small><strong>{rate(s.matched,s.attempts)}</strong>
          <small>{s.matched} / {s.attempts}</small></div>
      </div>
      <p className="metric-steps">{(['match','attempts','matched','ready'] as const).map(k=><span key={k}>{labels[k]} <strong>{s[k]}</strong></span>)}</p>
      <p>{l('全站发帖与评论按现存记录统计。曝光需可见满 1 秒。互动是开启个性化的会员端汇总，可能漏计。入队、配对、准备按服务器匹配票据计数。','Site totals count existing posts and replies. Impressions require one visible second. Member activity is sampled with personalization on and may be incomplete. Queue outcomes count server tickets.','全站發文與留言按現存記錄統計。曝光需可見滿 1 秒。互動是開啟個人化的會員端彙總，可能漏計。排隊、配對、準備按伺服器配對票據計數。')}</p>
      {breakdown(false)}{breakdown(true)}
      {data.news&&<NewsMetrics data={data.news}/>}
      {data.push&&<details>
        <summary>{l('好友动态系统推送','Friend story push','好友動態系統推播')}</summary>
        <p className="metric-steps">
          <span>{l('当前登记设备','Registered now','目前登記裝置')} <strong>{data.push.devices}</strong></span>
          <span>{l('服务已接收','Accepted','服務已接收')} <strong>{data.push.accepted}</strong></span>
          <span>{l('已跳过','Skipped','已略過')} <strong>{data.push.skipped}</strong></span>
          <span>{l('失败次数','Failed attempts','失敗次數')} <strong>{data.push.failed}</strong></span>
          <span>{l('失效设备','Expired devices','失效裝置')} <strong>{data.push.retired}</strong></span>
        </p>
        <p>{l('接收次数由推送服务确认，无法判断设备是否显示或用户是否已读。失败含重试，测试提醒不计入。',
          'Acceptance is confirmed by the push service. Display and reading are unknown. Failures include retries. Tests are excluded.',
          '接收次數由推播服務確認，無法判斷裝置是否顯示或用戶是否已讀。失敗含重試，測試提醒不計入。')}</p>
      </details>}
      <details>
        <summary>{l('游戏资讯来源','Game news sources','遊戲資訊來源')}</summary>
        <p>{l('近 24 小时更新的资讯源','News feeds refreshed in 24h','近 24 小時更新的資訊源')} {data.cache.feeds}
          {' / '}{data.cache.channels.filter(row=>row.automatic).length} · {l('访问时刷新','Refresh on access','瀏覽時更新')}</p>
        <p>{l('更新失败会保留原公告。到达可刷新时间后，由下次访问触发。','Previous links stay available on failure. The next visit after the listed time triggers a refresh.','更新失敗會保留原公告。到達可更新時間後，由下次瀏覽觸發。')}</p>
        <div className="metric-scroll"><table>
          <thead><tr><th>{l('游戏','Game','遊戲')}</th><th>{l('上次状态','Last status','上次狀態')}</th>
            <th>{l('可刷新时间','Eligible after','可更新時間')}</th>
            <th>{l('上次成功更新','Last refresh','上次成功更新')}</th></tr></thead>
          <tbody>{data.cache.channels.map(row=>{
            const game=gameFor(row.game);
            return <tr key={row.game}><th scope="row">{game?gameTitle(game,language):row.game}</th>
              <td>{row.automatic?outcome(row.status):l('官网直达','Official site','官網直達')}</td>
              <td>{!row.automatic||row.status==='pending'?'—':row.retry>data.now?
                new Date(row.retry).toLocaleString(language):l('下次访问','Next visit','下次瀏覽')}</td>
              <td>{row.refreshed?new Date(row.refreshed).toLocaleString(language):'—'}</td></tr>;
          })}</tbody>
        </table></div>
      </details>
      <p>{l('统计起点','From','統計起點')} {new Date(data.start).toLocaleString(language)}</p>
    </>}
  </Panel>;
}

function NewsMetrics({data}:{data:NewsStats}){
  const {l,language}=useHub();
  const names:Record<string,string>={
    lead:l('头条','Lead','頭條'),brief:l('简讯','Brief','簡訊'),compact:l('精简卡片','Compact','精簡卡片'),
    expanded:l('展开后','Expanded','展開後'),all:l('资讯窗口','News browser','資訊視窗'),rail:l('电脑组队栏','Team sidebar','電腦組隊欄')
  };
  const labels:Record<keyof NewsTotals,string>={
    news:l('资讯曝光','Impressions','資訊曝光'),readNews:l('官方原文','Source clicks','官方原文'),
    newsDiscuss:l('打开讨论','Opened discussion','開啟討論'),replies:l('留言','Replies','留言'),votes:l('投票','Votes','投票'),
    newsMatch:l('匹配点击','Match clicks','配對點擊'),attempts:l('实际入队','Queued','實際排隊'),
    matched:l('配到队友','Matched','配到隊友'),ready:l('双方准备','Both ready','雙方準備'),
    newsRecruit:l('查看招募','Recruitment clicks','檢視招募'),newsPlan:l('预约点击','Schedule clicks','預約點擊'),
    newsFold:l('摘要曝光','Summary views','摘要曝光'),newsExpand:l('展开摘要','Expansions','展開摘要')
  };
  const format=(key:string)=>{
    const game=gameFor(key);
    return game?gameTitle(game,language):names[key]||key;
  };
  const s=data.total;
  function table(layout:boolean){
    const keys=(Object.keys(labels) as (keyof NewsTotals)[]).filter(k=>!layout||!['replies','votes','newsFold','newsExpand'].includes(k));
    const rows=layout?Object.keys(names).filter(k=>data.layouts[k]).map(k=>[k,data.layouts[k]] as const):
      Object.entries(data.games).sort(([,a],[,b])=>b.attempts-a.attempts||b.news-a.news);
    if(!rows.length)return null;
    return <div className="metric-scroll"><table>
      <thead><tr><th>{layout?l('快讯位置','Placement','快訊位置'):l('游戏','Game','遊戲')}</th>
        {keys.map(k=><th key={k}>{labels[k]}</th>)}</tr></thead>
      <tbody>{rows.map(([key,row])=><tr key={key}><th scope="row">{format(key)}</th>
        {keys.map(k=><td key={k}>{row[k]}</td>)}</tr>)}</tbody>
    </table></div>;
  }
  return <details className="news-metrics">
    <summary>{l('快讯互动与匹配','News engagement and matches','快訊互動與配對')}</summary>
    <p className="metric-steps">{(Object.keys(labels) as (keyof NewsTotals)[]).map(k=><span key={k}>{labels[k]} <strong>{s[k]}</strong></span>)}</p>
    <p>{l('同款入队匹配率','Match rate per ticket','同款排隊配對率')} <b>{rate(s.matched,s.attempts)}</b>
      {' · '}{l('配对后双方准备率','Both ready per match','配對後雙方準備率')} <b>{rate(s.ready,s.matched)}</b></p>
    {table(true)}{table(false)}
    <p>{l('曝光和点击来自开启个性化的会员，摘要单独计数。投票和留言按参与时开启个性化、统计期内新增且仍保留的记录计算。匹配只统计从快讯或同款组队栏确认的同款单游戏票据，已包含在社区匹配合计中。',
      'Views and clicks are sampled from opted-in members. Summary views are separate. Votes and replies count retained, opted-in contributions created in this period. Confirmed single-game tickets for that same game from news or the sidebar also count in community totals.',
      '曝光和點擊來自開啟個人化的會員，摘要單獨計數。投票和留言統計參與時開啟個人化、期間內新增且仍保留的紀錄。配對只計入從快訊或同款組隊欄確認的同款單遊戲票券，已含在社群總計。')}</p>
  </details>;
}
