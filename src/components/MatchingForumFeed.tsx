import { useHub } from '../contexts/HubContext';
import { timeAgo } from '../utils/games';
import { Portrait } from './ui/portrait';
import { Spinner } from './Surface';

export function MatchingForumFeed() {
  const { posts, loading, l, language } = useHub();
  if (loading) return <Spinner/>;
  if (!posts.length) return <p>{l('暂时没有新帖子。','No recent posts.','暫時沒有新貼文。')}</p>;
  return <div className="queue-stories">
    {posts.slice(0,8).map(post => <div key={post.id}>
      <small><Portrait size={24} name={post.author?.name} avatar={post.author?.avatar}/>
        {post.author?.name}<time>{timeAgo(post.createdAt,language)}</time></small>
      <strong>{post.title}</strong>
      <p>{post.content}</p>
    </div>)}
  </div>;
}
