import { SquarePen } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { PostFeed } from './PostFeed';
import { Rail } from './HomePage';
import { categories, type Category } from '../utils/games';

export function ForumPage() {
  const { page, id, posts, bookmarks, l, open } = useHub();
  const tag = page === 'tag';
  const saved = page === 'bookmarks';
  const title = tag ? '#' + id : saved ? l('我的收藏','Saved posts','我的收藏') : l('社区广场','Community','社群廣場');
  const items = tag ? posts.filter(p => p.tags?.includes(id) || p.gameName === id)
    : saved ? bookmarks.map(key => posts.find(p => p.id === key)).filter(p => !!p) : posts;
  return <div className="with-rail">
    <div className="main-column">
      <div className="page-title">
        <h1>{title}</h1>
        <button className="btn soft" onClick={() => open('submit')}><SquarePen size={16}/>{l('发布新帖','New post','發表新貼文')}</button>
      </div>
      <PostFeed key={page+id} items={items} filters={!saved && !tag}
        start={!tag && categories.includes(id as Category) ? id as Category : 'all'}/>
    </div>
    <Rail/>
  </div>;
}
