import { SquarePen } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { PostFeed } from './PostFeed';
import { Rail } from './HomePage';
import { categories, type Category } from '../utils/games';

export function ForumPage() {
  const { page, id, l, open } = useHub();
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
      <PostFeed key={page+id} scope={scope} filters={!saved && !tag} sortable={!saved}
        start={!tag && categories.includes(id as Category) ? id as Category : 'all'}/>
    </div>
    <Rail/>
  </div>;
}
