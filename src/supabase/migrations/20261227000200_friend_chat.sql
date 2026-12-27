-- Keep existing DM history in the same KV table. Filter before any PostgREST row
-- limits and keep private conversations out of global prefix scans in the client API.
create index wasd_dm_sender on public.kv_store_b33c7dce
  ((value->>'senderId'), (value->>'recipientId'), (value->>'createdAt')) where key like 'message:%';
create index wasd_dm_recipient on public.kv_store_b33c7dce
  ((value->>'recipientId'), (value->>'createdAt')) where key like 'message:%';

create function public.wasd_chat(actor uuid, peer uuid, request_id uuid, body text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  k text;
  message jsonb;
  result jsonb;
begin
  if request_id is not null then
    -- A concurrent unfriend cannot interleave between this check and the insert.
    perform 1 from public.kv_store_b33c7dce
      where key = 'friendship:' || actor || ':' || peer and value->>'status' = 'active' for share;
    if not found then return '{"error":"not_friends"}'; end if;
    k := 'message:' || actor || ':' || peer || ':' || request_id;
    insert into public.kv_store_b33c7dce(key, value) values (k, jsonb_build_object(
      'id', k, 'senderId', actor, 'recipientId', peer, 'content', body,
      'read', false, 'createdAt', clock_timestamp()))
      on conflict (key) do nothing returning value into message;
    if found then
      perform public.wasd_signal(peer, 'message');
    else
      select value into message from public.kv_store_b33c7dce where key = k;
    end if;
    return jsonb_build_object('success', true, 'message', message);
  end if;

  if peer is null then
    with mine as (
      select value, case when value->>'senderId' = actor::text then value->>'recipientId'
                         else value->>'senderId' end as partner
      from public.kv_store_b33c7dce
      where key like 'message:%' and actor::text in (value->>'senderId', value->>'recipientId')
    ), latest as (
      select distinct on (partner) partner, value,
        count(*) filter (where value->>'recipientId' = actor::text and value->>'read' = 'false')
          over (partition by partner) as unread
      from mine order by partner, (value->>'createdAt')::timestamptz desc, value->>'id' desc
    )
    select jsonb_agg(jsonb_build_object(
      'userId', partner, 'userName', coalesce(profile.value->>'name', 'Player'),
      'userAvatar', profile.value->>'avatar', 'lastMessage', latest.value->>'content',
      'lastMessageTime', latest.value->>'createdAt', 'unreadCount', unread
    ) order by (latest.value->>'createdAt')::timestamptz desc) into result
    from latest left join public.kv_store_b33c7dce profile on profile.key = 'user:' || partner;
    return jsonb_build_object('conversations', coalesce(result, '[]'));
  end if;

  update public.kv_store_b33c7dce set value = value || '{"read": true}'::jsonb
    where key like 'message:%' and value->>'recipientId' = actor::text
    and value->>'senderId' = peer::text and value->>'read' = 'false';
  select jsonb_agg(value order by (value->>'createdAt')::timestamptz, value->>'id') into result from (
    select value from public.kv_store_b33c7dce
    where key like 'message:%' and (
      (value->>'senderId' = actor::text and value->>'recipientId' = peer::text) or
      (value->>'senderId' = peer::text and value->>'recipientId' = actor::text)
    ) order by (value->>'createdAt')::timestamptz desc, value->>'id' desc limit 100
  ) recent;
  return jsonb_build_object('messages', coalesce(result, '[]'));
end;
$$;
revoke execute on function public.wasd_chat from public, anon, authenticated;
grant execute on function public.wasd_chat to service_role;
