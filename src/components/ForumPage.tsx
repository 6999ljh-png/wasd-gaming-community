import { GameStrip } from './GameStrip';
import { CalendarDays,ChevronRight,SquarePen,Trophy } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { PostFeed } from './PostFeed';
import { Rail } from './CommunityRail';
import { categories, type Category } from '../utils/games';

export function ForumPage() {
  const { page, id, l, open, go } = useHub();
  const tag = page === 'tag';
  const saved = page === 'bookmarks';
  const title = tag ? '#' + id : saved ? l('我的收藏','Saved posts','我的收藏') : l('社区广场','Community','社群廣場');
  const scope = tag ? new URLSearchParams({tag:id}).toString() : saved ? 'saved=1' : '';
  return <div className="with-rail">
    <div className="main-column">
      <div className="page-title">
        <h1>{title}</h1>
        <button className="btn soft" onClick={() => open('submit')}><SquarePen size={16}/>{l('发布新帖','New post','發表新貼文')}</button>
      </div>
      {!tag&&!saved&&<>
        <GameStrip/>
        <section className="mobile-shortcuts">
          <button onClick={()=>go('events')}><CalendarDays/>{l('社区活动','Events','社群活動')}<ChevronRight/></button>
          <button onClick={()=>go('leaderboard')}><Trophy/>{l('排行榜','Leaderboard','排行榜')}<ChevronRight/></button>
        </section>
      </>}
      <PostFeed key={page+id} scope={scope} filters={!saved && !tag} sortable={!saved}
        start={!tag && categories.includes(id as Category) ? id as Category : 'all'}/>
    </div>
    <Rail/>
  </div>;
}
