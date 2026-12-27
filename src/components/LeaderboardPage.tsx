import { useState } from 'react';
import { Crown, Trophy } from 'lucide-react';
import { useCommunity } from '../contexts/CommunityContext';
import { useHub } from '../contexts/HubContext';
import { Portrait } from './ui/portrait';
import { Blank, Spinner, Panel } from './Surface';

export function LeaderboardPage() {
  const { l, go, user, open, players, loading } = useHub();
  const { friends } = useCommunity();
  const [circle,setCircle] = useState(false);
  const ids = new Set([user?.id,...friends.map(f => f.id)]);
  const ranked = circle ? players.filter(p => ids.has(p.id)) : players;
  const mine = ranked.findIndex(p => p.id === user?.id);
  return <div className="main-column narrow-page">
    <div className="page-title">
      <h1>{l('玩家排行榜','Leaderboard','玩家排行榜')}</h1>
      <div className="chips">
        <button aria-pressed={!circle} onClick={() => setCircle(false)}>{l('总榜','All','總榜')}</button>
        <button aria-pressed={circle} onClick={() => user ? setCircle(true) : open('auth')}>{l('好友榜','Friends','好友榜')}</button>
      </div>
    </div>
    <div className="rank-banner">
      <div><Trophy size={26}/><h2>{l('社区贡献榜','Community scores','社群貢獻榜')}</h2>
        <p>{l('发帖 +10 · 收到赞 +5 · 评论 +3','Post +10 · Like received +5 · Comment +3','發文 +10 · 獲讚 +5 · 留言 +3')}</p>
      </div>
      {mine >= 0 && <span><small>{l('我的排名','My rank','我的排名')}</small><b>#{mine+1}</b></span>}
    </div>
    {loading ? <Spinner/> : !ranked.length ? <Blank>{l('还没有上榜玩家。','No players yet.','還沒有上榜玩家。')}</Blank> :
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
