import { useEffect,useState } from 'react';
import { Crown, Trophy } from 'lucide-react';
import { useCommunity } from '../contexts/CommunityContext';
import { type Player,useHub } from '../contexts/HubContext';
import { Portrait } from './ui/portrait';
import { Blank, Spinner, Panel } from './Surface';

export function LeaderboardPage() {
  const { l, go, user, open, players, loading, api, errorText } = useHub();
  const [period,setPeriod]=useState<'all'|'week'|'month'>('all');
  const {friends}=useCommunity();
  const [selected,setCircle]=useState(false),circle=!!user&&selected;
  const query=circle?'period='+period+'&scope=friends':period==='all'?'':'period='+period;
  const key=[query,user?.id,circle&&friends.map(f=>f.id).join(',')].join('/');
  const [result,set]=useState<{key:string;data:Player[]}>(),[error,fail]=useState(false),[attempt,retry]=useState(0);
  const labels={all:l('全部时间','All time','全部時間'),week:l('本周','This week','本週'),month:l('本月','This month','本月')};
  useEffect(()=>{
    fail(false);set(undefined);
    if(!query)return;
    let live=true;
    void api<{leaderboard:Player[]}>('/leaderboard?'+query).then(res=>{
      if(live)set({key,data:res.leaderboard});
    }).catch(()=>{if(live)fail(true);});
    return ()=>{live=false;};
  },[query,key,api,attempt,players]);
  const board=!query?players:result?.key===key?result.data:undefined;
  const ranked=board||[];
  const mine = ranked.findIndex(p => p.id === user?.id);
  return <div className="main-column narrow-page">
    <div className="page-title">
      <h1>{l('玩家排行榜','Leaderboard','玩家排行榜')}</h1>
      <div className="chips">
        <button aria-pressed={!circle} onClick={() => setCircle(false)}>{l('总榜','All','總榜')}</button>
        <button aria-pressed={circle} onClick={() => user ? setCircle(true) : open('auth')}>{l('好友榜','Friends','好友榜')}</button>
      </div>
    </div>
    <div className="rank-period">{(['all','week','month'] as const).map(key=><button key={key} aria-pressed={key===period}
      onClick={()=>setPeriod(key)}>{labels[key]}</button>)}</div>
    <div className="rank-banner">
      <div><Trophy size={26}/><h2>{l('社区贡献榜','Community scores','社群貢獻榜')}</h2>
        <p>{l('发帖 +10 · 收到赞 +5 · 评论 +3','Post +10 · Like received +5 · Comment +3','發文 +10 · 獲讚 +5 · 留言 +3')}</p>
      </div>
      {mine >= 0 && <span><small>{l('我的排名','My rank','我的排名')}</small><b>#{mine+1}</b></span>}
    </div>
    {period!=='all'&&<p className="rank-explain">{l('按北京时间统计本期新帖、这些帖子获得的他人点赞和本期评论。周一及每月 1 日重新计分。',
      'Counts new posts, likes from others on those posts, and comments written this period. Resets Monday or the 1st, UTC+8.',
      '按北京時間統計本期新貼文、這些貼文獲得的他人按讚和本期留言。週一及每月 1 日重新計分。')}</p>}
    {error&&query?<div className="load-error">{errorText}<button className="text-link" onClick={()=>retry(n=>n+1)}>{l('重试','Retry','重試')}</button></div>:
      loading||!board ? <Spinner/> : !ranked.length ? <Blank>{l('还没有上榜玩家。','No players yet.','還沒有上榜玩家。')}</Blank> :
      <Panel className="scores">
        <div className="score-line"><span>#</span><span>{l('玩家','Player','玩家')}</span>
          <span>{l('发帖','Posts','發文')}</span><span>{l('获赞','Likes','獲讚')}</span>
          <span>{l('评论','Comments','留言')}</span><span>{l('积分','Score','積分')}</span></div>
        {ranked.map((player,i) => <button key={player.id} className={'score-line' + (i === mine ? ' current' : '')}
          onClick={() => go('player',player.id)}>
          <span className={'place place-' + (i+1)}>{i === 0 ? <Crown size={21} fill="currentColor"/> : i+1}</span>
          <span><Portrait avatar={player.avatar} name={player.name} size={41}/><strong>{player.name}</strong><small>LV. {player.level}</small></span>
          <span>{player.stats.postsCount}</span><span>{player.stats.likesReceived}</span><span>{player.stats.commentsCount}</span>
          <span>{player.score.toLocaleString()}</span>
        </button>)}
      </Panel>}
  </div>;
}
