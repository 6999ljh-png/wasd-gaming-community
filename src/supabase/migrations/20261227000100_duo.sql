-- Existing Figma Make projects already have this table. Keep all their rows.
-- Browsers call Edge Functions, including for profiles and private messages.
create table if not exists public.kv_store_b33c7dce (
  key text primary key,
  value jsonb not null
);
alter table public.kv_store_b33c7dce enable row level security;
revoke all on public.kv_store_b33c7dce from public, anon, authenticated;
grant select, insert, update, delete on public.kv_store_b33c7dce to service_role;

-- A single row is first a waiting seat, then a two-person room. Player-indexed arrays
-- use the same seat (1 or 2) throughout. Only the authenticated Edge Function writes.
create table public.wasd_duos (
  id uuid primary key default gen_random_uuid(),
  game text not null,
  mode text not null,
  players uuid[] not null check (cardinality(players) between 1 and 2),
  tickets uuid[] not null,
  mics boolean[] not null,
  -- null = waiting for confirmation, '' = ready without sharing a game ID.
  tags text[] not null default array[null, null]::text[],
  heartbeat_until timestamptz[] not null,
  ready_until timestamptz,
  expires_at timestamptz generated always as
    (least(heartbeat_until[1], heartbeat_until[2], ready_until)) stored,
  created_at timestamptz not null default now(),
  messages jsonb not null default '[]'::jsonb,
  check (cardinality(players) = cardinality(tickets) and cardinality(players) = cardinality(mics)),
  check (players[1] is distinct from players[2])
);
create index wasd_duos_participants on public.wasd_duos using gin (players);
create index wasd_duos_waiting on public.wasd_duos (game, mode, created_at) where players[2] is null;
create index wasd_duos_expiry on public.wasd_duos (expires_at);
alter table public.wasd_duos enable row level security;
revoke all on public.wasd_duos from public, anon, authenticated;
grant select, insert, update, delete on public.wasd_duos to service_role;

-- Realtime transports invalidations only. All messages and room details are fetched
-- through authenticated endpoints, including after reconnects / lost notifications.
create table public.wasd_signals (
  user_id uuid primary key,
  type text not null check (type in ('match', 'friends', 'message')),
  version uuid not null default gen_random_uuid()
);
alter table public.wasd_signals enable row level security;
revoke all on public.wasd_signals from public, anon, authenticated;
grant select on public.wasd_signals to authenticated;
grant select, insert, update on public.wasd_signals to service_role;
create policy read_own_signal on public.wasd_signals
  for select to authenticated using ((select auth.uid()) = user_id);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.wasd_signals;
  end if;
end;
$$;

create function public.wasd_signal(recipient uuid, event_type text)
returns void language sql security invoker set search_path = '' as $$
  insert into public.wasd_signals(user_id, type) values (recipient, event_type)
  on conflict (user_id) do update set type = excluded.type, version = excluded.version;
$$;
revoke execute on function public.wasd_signal from public, anon, authenticated;
grant execute on function public.wasd_signal to service_role;

-- Each invocation runs in one transaction. The authenticated actor comes from
-- supabase.auth.getUser on the server, never from an untrusted request body.
create function public.wasd_duo(operation text, actor uuid, input jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  room public.wasd_duos;
  ticket uuid := (input->>'ticketId')::uuid;
  seat int;
  peer int;
  profile jsonb;
  changed boolean := false;
  ts timestamptz := clock_timestamp();
  lease constant interval := interval '45 seconds';
begin
  -- Serialize a player's tabs. Serialize joins for each game/mode as well, so two
  -- simultaneous first arrivals cannot both see an empty queue and get stranded.
  perform pg_advisory_xact_lock(64101, hashtext(actor::text));
  if operation = 'join' then
    perform pg_advisory_xact_lock(64102, hashtext((input->>'game') || ':' || (input->>'mode')));
    delete from public.wasd_duos where id in (
      select id from public.wasd_duos where expires_at <= ts for update skip locked
    );
  end if;
  select * into room from public.wasd_duos where players @> array[actor] for update;
  ts := clock_timestamp();

  if room.expires_at <= ts then
    delete from public.wasd_duos where id = room.id;
    room := null;
  end if;

  if operation = 'join' and room.id is null then
    select * into room from public.wasd_duos
      where game = input->>'game' and mode = input->>'mode'
        and players[2] is null and expires_at > ts
      order by created_at limit 1 for update;
    if room.id is null then
      insert into public.wasd_duos(game, mode, players, tickets, mics, heartbeat_until)
        values (input->>'game', input->>'mode', array[actor], array[ticket],
          array[(input->>'mic')::boolean], array[ts + lease])
        returning * into room;
    else
      room.players[2] := actor;
      room.tickets[2] := ticket;
      room.mics[2] := (input->>'mic')::boolean;
      room.ready_until := ts + interval '60 seconds';
      changed := true;
    end if;
  end if;

  seat := array_position(room.players, actor);
  peer := 3 - seat;
  if room.id is null or (ticket is not null and ticket <> room.tickets[seat]) then
    if operation in ('status', 'leave') then return '{"status":"idle"}'::jsonb; end if;
    return '{"error":"stale_session"}'::jsonb;
  end if;

  if operation = 'leave' then
    delete from public.wasd_duos where id = room.id;
    if room.players[peer] is not null then perform public.wasd_signal(room.players[peer], 'match'); end if;
    return '{"status":"idle"}'::jsonb;
  end if;

  if operation in ('ready', 'message') then
    if room.players[peer] is null or room.id is distinct from (input->>'matchId')::uuid then
      return '{"error":"stale_session"}'::jsonb;
    end if;
    if operation = 'ready' and room.tags[seat] is null then
      room.tags[seat] := coalesce(input->>'gameTag', '');
      if room.tags[peer] is not null then room.ready_until := null; end if;
      changed := true;
    elsif operation = 'message' and not exists (
      select 1 from jsonb_array_elements(room.messages) msg
      where msg->>'id' = input->>'id' and msg->>'senderId' = actor::text
    ) then
      room.messages := room.messages || jsonb_build_object(
        'id', input->>'id', 'senderId', actor, 'text', input->>'text', 'createdAt', ts);
      if jsonb_array_length(room.messages) > 50 then room.messages := room.messages - 0; end if;
      changed := true;
    end if;
  end if;

  room.heartbeat_until[seat] := ts + lease;
  update public.wasd_duos set players = room.players, tickets = room.tickets, mics = room.mics,
    tags = room.tags, heartbeat_until = room.heartbeat_until, ready_until = room.ready_until,
    messages = room.messages where id = room.id;
  if changed then perform public.wasd_signal(room.players[peer], 'match'); end if;

  if room.players[peer] is null then
    return jsonb_build_object('status', 'searching', 'ticketId', room.tickets[seat],
      'game', room.game, 'mode', room.mode, 'mic', room.mics[seat], 'startedAt', room.created_at);
  end if;
  select value into profile from public.kv_store_b33c7dce where key = 'user:' || room.players[peer];
  return jsonb_build_object('status', 'found', 'matchId', room.id, 'ticketId', room.tickets[seat],
    'game', room.game, 'mode', room.mode, 'mic', room.mics[seat],
    'ready', room.tags[seat] is not null, 'readyUntil', room.ready_until,
    'messages', room.messages, 'opponent', jsonb_build_object(
      'id', room.players[peer], 'name', profile->>'name', 'avatar', profile->>'avatar',
      'level', profile->'level', 'mic', room.mics[peer], 'ready', room.tags[peer] is not null,
      'gameTag', case when room.tags[seat] is not null then room.tags[peer] end
    ));
end;
$$;
revoke execute on function public.wasd_duo from public, anon, authenticated;
grant execute on function public.wasd_duo to service_role;
