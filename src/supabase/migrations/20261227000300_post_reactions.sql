-- Lock the post even on the first reaction, before a reactions row exists.
create function public.wasd_react(post_id text, actor uuid, emoji text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  k text := 'reactions:' || post_id;
  reactions jsonb;
  users jsonb;
  adding boolean;
begin
  perform 1 from public.kv_store_b33c7dce where key = post_id and key like 'post:%' for update;
  if not found then return '{"error":"post_missing"}'; end if;

  select value into reactions from public.kv_store_b33c7dce where key = k;
  reactions := coalesce(reactions, '{}');
  users := coalesce(reactions->emoji->'users', '[]');
  adding := not (users ? actor::text);
  if adding then
    users := users || to_jsonb(actor);
  else
    users := users - actor::text;
  end if;
  if jsonb_array_length(users) = 0 then
    reactions := reactions - emoji;
  else
    reactions := jsonb_set(reactions, array[emoji],
      jsonb_build_object('users', users, 'count', jsonb_array_length(users)));
  end if;
  insert into public.kv_store_b33c7dce(key, value) values (k, reactions)
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('success', true, 'reactions', reactions, 'userReacted', adding);
end;
$$;
revoke execute on function public.wasd_react from public, anon, authenticated;
grant execute on function public.wasd_react to service_role;
