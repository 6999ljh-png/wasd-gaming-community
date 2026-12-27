-- Operations which compete for the last event seat or modify the same post
-- must see one another's writes. Keep the existing KV data and response shapes.
create function public.wasd_stat(player text, field text, amount int, xp int)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  profile jsonb;
  points int;
  stats jsonb;
begin
  select value into profile from public.kv_store_b33c7dce where key = 'user:' || player for update;
  if not found then return; end if;
  stats := coalesce(profile->'stats', '{}');
  stats := stats || jsonb_build_object(field, greatest(0, coalesce((stats->>field)::int,0) + amount));
  points := greatest(0, coalesce((profile->>'experience')::int,0) + xp);
  update public.kv_store_b33c7dce set value = profile || jsonb_build_object(
    'stats', stats, 'experience', points, 'level', greatest(1, floor(sqrt(points / 100.0))::int)
  ) where key = 'user:' || player;
end;
$$;

alter table public.wasd_signals drop constraint wasd_signals_type_check;
alter table public.wasd_signals add constraint wasd_signals_type_check
  check (type in ('match', 'friends', 'message', 'community'));

create function public.wasd_notice(recipient text, actor uuid, action text, target text, message text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  profile jsonb;
  note_id text := 'notification:' || recipient || ':' || gen_random_uuid();
begin
  if recipient is null or recipient = actor::text then return; end if;
  select value into profile from public.kv_store_b33c7dce where key = 'user:' || actor;
  insert into public.kv_store_b33c7dce(key,value) values(note_id,jsonb_build_object(
    'id',note_id,'type',action,'actorId',actor,'actorName',profile->>'name','actorAvatar',profile->>'avatar',
    'targetType',split_part(target,':',1),'targetId',target,'content',message,
    'timestamp',clock_timestamp(),'read',false
  ));
  -- Legacy imports can have non-UUID owners, who do not have a Realtime channel.
  if recipient ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    perform public.wasd_signal(recipient::uuid, 'community');
  end if;
end;
$$;

create function public.wasd_action(kind text, actor uuid, item_id text, payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  key_id text;
  members jsonb;
  upvotes jsonb;
  downvotes jsonb;
  was_liked boolean;
  delta int;
  owner_id text;
  contribution record;
  note_kind text;
  comment jsonb;
  result jsonb := '{"success":true}';
begin
  if kind <> 'view' and actor is null then return '{"error":"forbidden"}'; end if;
  if kind in ('join', 'leave', 'cancel') then
    select value into item from public.kv_store_b33c7dce where key = item_id and key like 'event:%' for update;
    if not found then return '{"error":"missing"}'; end if;
    members := coalesce(item->'participants', '[]');
    if kind = 'cancel' and item->>'creatorId' <> actor::text then return '{"error":"forbidden"}'; end if;
    if item->>'status' <> 'upcoming' or (item->>'startDate')::timestamptz <= now() then
      return '{"error":"closed"}';
    end if;
    if kind = 'cancel' then
      item := item || '{"status":"cancelled"}';
      for owner_id in select distinct value from jsonb_array_elements_text(members) order by value loop
        perform public.wasd_notice(owner_id,actor,kind,item_id,item->>'title');
      end loop;
    elsif kind = 'leave' then
      if item->>'creatorId' = actor::text then return '{"error":"host"}'; end if;
      if members ? actor::text then
        perform public.wasd_notice(item->>'creatorId',actor,kind,item_id,item->>'title');
      end if;
      members := members - actor::text;
    elsif not (members ? actor::text) then
      if jsonb_array_length(members) >= (item->>'maxParticipants')::int then return '{"error":"full"}'; end if;
      members := members || to_jsonb(actor);
      perform public.wasd_notice(item->>'creatorId',actor,kind,item_id,item->>'title');
    end if;
    item := item || jsonb_build_object('participants', members);
    update public.kv_store_b33c7dce set value = item where key = item_id;
    return result || jsonb_build_object('event', item);
  end if;

  if kind = 'publish' then
    insert into public.kv_store_b33c7dce(key, value) values (item_id, payload);
    perform public.wasd_stat(actor::text, 'postsCount', 1, 50);
    return result || jsonb_build_object('post', payload);
  end if;
  select value into item from public.kv_store_b33c7dce where key = item_id and key like 'post:%' for update;
  if not found then return '{"error":"missing"}'; end if;
  owner_id := item->>'userId';

  if kind = 'bookmark' then
    key_id := 'bookmarks:' || actor;
    insert into public.kv_store_b33c7dce(key,value) values (key_id, '[]') on conflict do nothing;
    select value into members from public.kv_store_b33c7dce where key = key_id for update;
    if members ? item_id or members ? substr(item_id,6) then
      members := members - item_id - substr(item_id,6);
    else members := jsonb_build_array(item_id) || members; end if;
    update public.kv_store_b33c7dce set value = members where key = key_id;
    return result || jsonb_build_object('isBookmarked', members ? item_id);
  elsif kind = 'view' then
    item := item || jsonb_build_object('views', coalesce((item->>'views')::int,0) + 1);
    result := result || jsonb_build_object('views',item->'views');
  elsif kind in ('like','dislike') then
    upvotes := coalesce(item->'likedBy', '[]');
    downvotes := coalesce(item->'dislikedBy', '[]');
    was_liked := upvotes ? actor::text;
    if kind = 'like' and not was_liked then
      upvotes := upvotes || to_jsonb(actor);
      note_kind := 'like';
    else upvotes := upvotes - actor::text; end if;
    if kind = 'dislike' and not (downvotes ? actor::text) then downvotes := downvotes || to_jsonb(actor);
    else downvotes := downvotes - actor::text; end if;
    delta := (upvotes ? actor::text)::int - was_liked::int;
    if delta <> 0 then perform public.wasd_stat(owner_id, 'likesReceived', delta, 10*delta); end if;
    item := item || jsonb_build_object('likedBy', upvotes, 'dislikedBy', downvotes,
      'likes', jsonb_array_length(upvotes), 'dislikes', jsonb_array_length(downvotes));
    result := result || jsonb_build_object('likes', item->'likes', 'dislikes', item->'dislikes',
      'isLiked', upvotes ? actor::text, 'isDisliked', downvotes ? actor::text);
  elsif kind in ('comment','uncomment') then
    if kind = 'comment' then
      key_id := 'comment:' || item_id || ':' || gen_random_uuid();
      comment := jsonb_build_object('id',key_id,'postId',item_id,'userId',actor,'content',payload->>'content',
        'likes',0,'createdAt',clock_timestamp());
      insert into public.kv_store_b33c7dce(key,value) values(key_id,comment);
      delta := 1;
      note_kind := 'comment';
      result := result || jsonb_build_object('comment',comment);
    else
      delete from public.kv_store_b33c7dce where key = payload->>'id' and key like 'comment:%'
        and value->>'postId' = item_id and value->>'userId' = actor::text;
      if not found then return '{"error":"forbidden"}'; end if;
      delta := -1;
    end if;
    perform public.wasd_stat(actor::text, 'commentsCount', delta, 5*delta);
    item := item || jsonb_build_object('comments',greatest(0,coalesce((item->>'comments')::int,0)+delta));
  elsif kind = 'delete' then
    if owner_id is distinct from actor::text then return '{"error":"forbidden"}'; end if;
    for contribution in
      select value->>'userId' as player, count(*)::int as total from public.kv_store_b33c7dce
      where key like 'comment:%' and value->>'postId'=item_id group by 1 order by 1
    loop
      perform public.wasd_stat(contribution.player, 'commentsCount', -contribution.total, -5*contribution.total);
    end loop;
    update public.kv_store_b33c7dce set value = value - item_id - substr(item_id,6)
      where key like 'bookmarks:%' and (value ? item_id or value ? substr(item_id,6));
    delete from public.kv_store_b33c7dce where key like 'reply:%' and value->>'commentId' in (
      select key from public.kv_store_b33c7dce where key like 'comment:%' and value->>'postId'=item_id
    );
    delete from public.kv_store_b33c7dce where key in (item_id, 'reactions:' || item_id)
      or (key like 'comment:%' and value->>'postId'=item_id)
      or (key like 'notification:%' and value->>'targetId'=item_id);
    perform public.wasd_stat(owner_id, 'postsCount', -1, -50);
    delta := coalesce((item->>'likes')::int,0);
    if delta > 0 then perform public.wasd_stat(owner_id, 'likesReceived', -delta, -10*delta); end if;
    return result;
  else return '{"error":"unknown"}';
  end if;
  update public.kv_store_b33c7dce set value = item where key = item_id;
  if note_kind is not null then
    perform public.wasd_notice(owner_id,actor,note_kind,item_id,coalesce(payload->>'content',item->>'title'));
  end if;
  return result;
end;
$$;

revoke execute on function public.wasd_stat, public.wasd_notice, public.wasd_action from public, anon, authenticated;
grant execute on function public.wasd_stat, public.wasd_notice, public.wasd_action to service_role;
