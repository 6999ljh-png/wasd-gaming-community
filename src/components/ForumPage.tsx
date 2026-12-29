import { SquarePen } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { PostFeed } from './PostFeed';
import { Rail } from './CommunityRail';
import { categories, type Category } from '../utils/games';

export function ForumPage() {
  const { page, id, l, open, user } = useHub();
  const key=page+'/'+id+'/'+(user?.id||'guest');
  if(page==='forum')return <PostFeed key={key} start={categories.includes(id as Category)?id as Category:'all'}/>;
  const saved=page==='bookmarks';
  return <div className="with-rail">
    <div className="main-column">
      <div className="page-title">
        <h1>{saved?l('我的收藏','Saved posts','我的收藏'):'#'+id}</h1>
        <button className="btn soft" onClick={()=>open('submit')}><SquarePen size={16}/>{l('发布新帖','New post','發表新貼文')}</button>
      </div>
      <PostFeed key={key} scope={saved?'saved=1':new URLSearchParams({tag:id}).toString()} filters={false} sortable={!saved}/>
    </div>
    <Rail/>
  </div>;
}
