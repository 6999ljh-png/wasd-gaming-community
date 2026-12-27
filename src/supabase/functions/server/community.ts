import type { Context, Hono } from 'npm:hono@4.13.28';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2.49.8';
import * as kv from './kv_store.tsx';

const base = '/make-server-b33c7dce';
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const media = (url: unknown) => typeof url === 'string' && url.length < 2048 &&
  /^(https:\/\/[^/]|\/media\/[a-z0-9-]+\.)/i.test(url);
const canonicalPost = (id: string) => id.startsWith('post:') ? id : 'post:' + id;

export async function withAuthors(posts: any[]) {
  const ids = Array.from(new Set(posts.map(post => post.userId)));
  const authors = new Map();
  for (let i = 0; i < ids.length; i += 60) {
    const page = await kv.mget(ids.slice(i, i + 60).map(id => 'user:' + id));
    for (const { id, name, avatar, level } of page) authors.set(id, { id, name, avatar, level });
  }
  return posts.map(post => ({ ...post, author: authors.get(post.userId) ?? null }));
}

export function mountCommunity(app: Hono, supabase: SupabaseClient) {
  const act = (kind: string) => async (c: Context) => {
    let actor = null;
    if (kind !== 'view') {
      const token = c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
      if (!token) return c.json({ error: 'Login required' }, 401);
      const { data: { user }, error } = await supabase.auth.getUser(token);
      if (error || !user) return c.json({ error: 'Login required' }, 401);
      actor = user.id;
    }
    const body = await c.req.json().catch(() => null);
    const param = c.req.param('postId');
    let item_id = param ? canonicalPost(param) : c.req.param('eventId');
    let payload: Record<string, unknown> = {};
    if (kind === 'publish') {
      const title = clean(body?.title);
      const content = clean(body?.content);
      const gameName = clean(body?.gameName);
      const type = clean(body?.type) || 'discussion';
      const images = body?.images ?? [];
      const videoUrl = clean(body?.videoUrl);
      if (!title || !content || title.length > 100 || content.length > 5000 || gameName.length > 80 ||
        !['team','guide','discussion','text','video','highlight'].includes(type) ||
        !Array.isArray(images) || images.length > 4 || !images.every(media) ||
        (videoUrl && (!videoUrl.startsWith('https://') || !URL.canParse(videoUrl) || videoUrl.length > 2048))) {
        return c.json({ error: 'Invalid post' }, 400);
      }
      const tags = Array.from(new Set<string>((Array.isArray(body.tags) ? body.tags : [])
        .map((v: unknown) => clean(v).replace(/^#+/, '')).filter((v: string) => v && v.length <= 20))).slice(0, 5);
      item_id = 'post:' + Date.now() + ':' + crypto.randomUUID();
      payload = {
        id: item_id, userId: actor, type, gameName, title, content, tags, images, videoUrl,
        likes: 0, dislikes: 0, likedBy: [], dislikedBy: [], comments: 0, views: 0,
        createdAt: new Date().toISOString(),
      };
    }
    if (kind === 'comment') {
      const content = clean(body?.content);
      if (!content || content.length > 1000) return c.json({ error: 'Invalid comment' }, 400);
      payload = { content };
    }
    if (kind === 'uncomment') {
      const id = c.req.param('commentId') ?? '';
      const comment = id.startsWith('comment:') && await kv.get(id);
      if (!comment) return c.json({ error: 'Comment not found' }, 404);
      item_id = comment.postId;
      payload = { id };
    }
    const { data, error } = await supabase.rpc('wasd_action', { kind, actor, item_id, payload });
    if (error || !data) return c.json({ error: 'Community unavailable' }, 503);
    if (data.error) return c.json(data, data.error === 'missing' ? 404 : data.error === 'forbidden' ? 403 : 409);
    if (data.comment) [data.comment] = await withAuthors([data.comment]);
    return c.json(data);
  };

  app.post(base + '/posts', act('publish'));
  for (const kind of ['like', 'dislike', 'view']) app.post(base + '/posts/:postId/' + kind, act(kind));
  app.post(base + '/posts/:postId/comments', act('comment'));
  app.delete(base + '/posts/:postId', act('delete'));
  app.delete(base + '/comments/:commentId', act('uncomment'));
  app.post(base + '/bookmarks/:postId', act('bookmark'));
  for (const kind of ['join', 'leave', 'cancel']) app.post(base + '/events/:eventId/' + kind, act(kind));

  app.get(base + '/posts', async c => {
    const posts = await kv.getByPrefix('post:');
    posts.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return c.json({ posts: await withAuthors(posts) });
  });
  app.get(base + '/tags', async c => {
    const counts = new Map<string, number>();
    for (const post of await kv.getByPrefix('post:')) {
      for (const tag of post.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const tags = [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);
    return c.json({ tags: tags.slice(0, 50) });
  });
  app.get(base + '/tags/:tag/posts', async c => {
    const tag = c.req.param('tag') ?? '';
    const posts = (await kv.getByPrefix('post:'))
      .filter(p => p.tags?.some((t: string) => t.toLowerCase() === tag.toLowerCase()))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return c.json({ posts: await withAuthors(posts), tag });
  });
}
