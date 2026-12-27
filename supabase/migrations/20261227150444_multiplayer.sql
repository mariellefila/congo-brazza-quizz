begin;

create schema multiplayer;
revoke all on schema multiplayer from public, anon, authenticated;

create table multiplayer.sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null references auth.users on delete cascade,
  mode text not null check (mode in ('network', 'room')),
  category_id text not null references public.categories,
  question_count integer not null check (question_count between 1 and 30),
  seconds integer not null check (seconds between 5 and 120),
  max_players integer not null,
  current_round integer not null default 0,
  deadline timestamptz,
  finished boolean not null default false,
  projection_hash bytea,
  expires_at timestamptz not null default clock_timestamp() + interval '24 hours',
  check ((mode = 'network' and max_players between 2 and 10)
      or (mode = 'room' and max_players between 4 and 200))
);
create index on multiplayer.sessions (expires_at);

create table multiplayer.rounds (
  game_id uuid references multiplayer.sessions on delete cascade,
  number integer,
  question text not null,
  image text,
  choices jsonb not null,
  correct_choice text not null check (correct_choice in ('A','B','C','D')),
  primary key (game_id, number)
);

create table multiplayer.members (
  game_id uuid references multiplayer.sessions on delete cascade,
  user_id uuid references auth.users on delete cascade,
  name text not null,
  avatar text,
  primary key (game_id, user_id)
);

create table multiplayer.responses (
  game_id uuid,
  round integer,
  user_id uuid,
  choice text not null check (choice in ('A','B','C','D')),
  primary key (game_id, round, user_id),
  foreign key (game_id, round) references multiplayer.rounds on delete cascade,
  foreign key (game_id, user_id) references multiplayer.members on delete cascade
);

alter table multiplayer.sessions enable row level security;
alter table multiplayer.rounds enable row level security;
alter table multiplayer.members enable row level security;
alter table multiplayer.responses enable row level security;

create function multiplayer.actor() returns uuid
language plpgsql set search_path = pg_catalog as $$
begin
  if auth.uid() is null then raise exception 'MP_AUTH_REQUIRED'; end if;
  return auth.uid();
end;
$$;

-- Every write for a given session takes this lock before checking its phase.
create function multiplayer.lock_session(p_game_id uuid, p_host boolean)
returns multiplayer.sessions
language plpgsql set search_path = pg_catalog as $$
declare
  v_actor uuid := multiplayer.actor();
  v_game multiplayer.sessions;
begin
  select * into v_game from multiplayer.sessions where id = p_game_id for update;
  if not found or v_game.expires_at <= clock_timestamp() then raise exception 'MP_NOT_FOUND'; end if;
  if p_host and v_game.host_id <> v_actor then raise exception 'MP_FORBIDDEN'; end if;
  return v_game;
end;
$$;

create function public.mp_create(
  p_mode text, p_category_id text, p_question_count integer, p_seconds integer, p_max_players integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_actor uuid := multiplayer.actor();
  v_game multiplayer.sessions;
  v_count integer;
begin
  if p_mode is null or p_mode not in ('network','room')
    or p_question_count is null or p_question_count not between 1 and 30
    or p_seconds is null or p_seconds not between 5 and 120
    or p_max_players is null
    or (p_mode = 'network' and p_max_players not between 2 and 10)
    or (p_mode = 'room' and p_max_players not between 4 and 200)
    or not exists (select from public.categories where id = p_category_id)
  then raise exception 'MP_INVALID_INPUT'; end if;

  loop
    insert into multiplayer.sessions (code, host_id, mode, category_id, question_count, seconds, max_players)
    values (upper(left(replace(gen_random_uuid()::text, '-', ''), 10)),
            v_actor, p_mode, p_category_id, p_question_count, p_seconds, p_max_players)
    on conflict (code) do nothing returning * into v_game;
    exit when found;
  end loop;

  -- Snapshot the question bank and shuffle each round's choice mapping.
  insert into multiplayer.rounds (game_id, number, question, image, choices, correct_choice)
  select v_game.id, row_number() over (), q.question, q.image, c.choices, c.correct_choice
  from (
    select question, image, options, answer
    from public.questions
    where category_id = p_category_id
      and case when jsonb_typeof(options) = 'array' then jsonb_array_length(options) = 4 else false end
      and (select count(distinct value) from jsonb_array_elements(
        case when jsonb_typeof(options) = 'array' then options else '[]'::jsonb end
      ) where jsonb_typeof(value) = 'string' and value <> '""'::jsonb) = 4
      and options @> jsonb_build_array(answer)
    order by random()
    limit p_question_count
  ) q
  cross join lateral (
    select jsonb_object_agg(letter, label) as choices,
           max(letter) filter (where label = q.answer) as correct_choice
    from (
      select chr(64 + row_number() over (order by random())::integer) as letter, label
      from jsonb_array_elements_text(q.options) as labels(label)
    ) shuffled
  ) c;
  get diagnostics v_count = row_count;
  if v_count <> p_question_count then raise exception 'MP_NOT_ENOUGH_QUESTIONS'; end if;
  return jsonb_build_object('game_id', v_game.id, 'code', v_game.code);
end;
$$;

create function public.mp_join(p_code text, p_name text, p_avatar text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_actor uuid := multiplayer.actor();
  v_game multiplayer.sessions;
begin
  select * into v_game from multiplayer.sessions where code = upper(btrim(p_code)) for update;
  if not found or v_game.expires_at <= clock_timestamp() then raise exception 'MP_NOT_FOUND'; end if;
  if v_game.host_id = v_actor then raise exception 'MP_FORBIDDEN'; end if;
  if not exists (select from multiplayer.members where game_id = v_game.id and user_id = v_actor) then
    if v_game.current_round <> 0 then raise exception 'MP_INVALID_PHASE'; end if;
    if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or char_length(p_avatar) > 250
    then raise exception 'MP_INVALID_INPUT'; end if;
    if (select count(*) from multiplayer.members where game_id = v_game.id) >= v_game.max_players
    then raise exception 'MP_FULL'; end if;
    insert into multiplayer.members values (v_game.id, v_actor, btrim(p_name), p_avatar);
  end if;
  return jsonb_build_object('game_id', v_game.id, 'code', v_game.code);
end;
$$;

create function public.mp_start(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
begin
  if v_game.current_round <> 0 then raise exception 'MP_INVALID_PHASE'; end if;
  if (select count(*) from multiplayer.members where game_id = p_game_id)
      < (case when v_game.mode = 'room' then 4 else 2 end)
  then raise exception 'MP_NOT_ENOUGH_PLAYERS'; end if;
  update multiplayer.sessions set current_round = 1,
    deadline = clock_timestamp() + make_interval(secs => v_game.seconds)
  where id = p_game_id;
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.mp_next(p_game_id uuid, p_round integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
begin
  if p_round is distinct from v_game.current_round then raise exception 'MP_STALE_ROUND'; end if;
  if v_game.current_round = 0 or v_game.finished or clock_timestamp() < v_game.deadline
  then raise exception 'MP_INVALID_PHASE'; end if;
  if v_game.current_round = v_game.question_count then
    update multiplayer.sessions set finished = true where id = p_game_id;
  else
    update multiplayer.sessions set current_round = current_round + 1,
      deadline = clock_timestamp() + make_interval(secs => v_game.seconds)
    where id = p_game_id;
  end if;
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.mp_answer(p_game_id uuid, p_round integer, p_choice text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, false);
  v_actor uuid := auth.uid();
begin
  if not exists (select from multiplayer.members where game_id = p_game_id and user_id = v_actor)
  then raise exception 'MP_FORBIDDEN'; end if;
  if p_round is distinct from v_game.current_round then raise exception 'MP_STALE_ROUND'; end if;
  if v_game.current_round = 0 then raise exception 'MP_INVALID_PHASE'; end if;
  if clock_timestamp() >= v_game.deadline then raise exception 'MP_DEADLINE'; end if;
  if p_choice is null or p_choice not in ('A','B','C','D') then raise exception 'MP_INVALID_INPUT'; end if;
  insert into multiplayer.responses values (p_game_id, p_round, v_actor, p_choice)
  on conflict do nothing;
  if not found then raise exception 'MP_ALREADY_ANSWERED'; end if;
  return '{"accepted":true}'::jsonb;
end;
$$;

create function public.mp_projection_link(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
  v_token text := gen_random_uuid()::text || gen_random_uuid()::text;
begin
  if v_game.mode <> 'room' then raise exception 'MP_FORBIDDEN'; end if;
  update multiplayer.sessions set projection_hash = sha256(convert_to(v_token, 'UTF8'))
  where id = p_game_id;
  return jsonb_build_object('game_id', p_game_id, 'token', v_token);
end;
$$;

create function multiplayer.snapshot(p_game_id uuid, p_token text, p_projection boolean)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  v_now timestamptz;
  v_game multiplayer.sessions;
  v_round multiplayer.rounds;
  v_actor uuid;
  v_host boolean := false;
  v_phase text;
  v_state jsonb;
  v_ranking jsonb;
  v_question_stats jsonb;
begin
  -- Wait for any accepted, in-flight response before computing the result.
  select * into v_game from multiplayer.sessions where id = p_game_id for share;
  v_now := clock_timestamp();
  if not found or v_game.expires_at <= v_now then raise exception 'MP_NOT_FOUND'; end if;
  if p_projection then
    if v_game.mode <> 'room' or p_token is null or length(p_token) <> 72
      or v_game.projection_hash is distinct from sha256(convert_to(p_token, 'UTF8'))
    then raise exception 'MP_FORBIDDEN'; end if;
  else
    v_actor := multiplayer.actor();
    v_host := v_game.host_id = v_actor;
    if not v_host and not exists (
      select from multiplayer.members where game_id = p_game_id and user_id = v_actor
    ) then raise exception 'MP_FORBIDDEN'; end if;
  end if;

  v_phase := case
    when v_game.finished then 'finished'
    when v_game.current_round = 0 then 'lobby'
    when v_now < v_game.deadline then 'question'
    else 'results'
  end;
  v_state := jsonb_build_object('game_id', p_game_id, 'mode', v_game.mode,
    'phase', v_phase, 'round', v_game.current_round, 'question_count', v_game.question_count,
    'server_now', v_now, 'deadline', v_game.deadline);
  if v_host then
    v_state := v_state || jsonb_build_object('code', v_game.code);
  end if;
  if v_host or (not p_projection and v_phase = 'lobby') then
    v_state := v_state || jsonb_build_object('players', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'avatar', avatar) order by name, user_id), '[]'::jsonb)
      from multiplayer.members where game_id = p_game_id
    ));
  end if;
  if not p_projection and not v_host then
    v_state := v_state || jsonb_build_object('choice_ids',
      case when v_phase = 'lobby' then '[]'::jsonb else '["A","B","C","D"]'::jsonb end,
      'answered', exists (select from multiplayer.responses
        where game_id = p_game_id and round = v_game.current_round and user_id = v_actor));
  end if;

  if not (v_host or p_projection or v_game.mode = 'network') or v_phase = 'lobby' then
    return v_state;
  end if;
  select * into strict v_round from multiplayer.rounds where game_id = p_game_id and number = v_game.current_round;
  if v_phase in ('question','results') then
    v_state := v_state || jsonb_build_object('question',
      jsonb_build_object('text', v_round.question, 'image', v_round.image, 'choices', v_round.choices));
  end if;
  if v_phase in ('results','finished') then
    with scores as (
      select m.user_id, m.name, m.avatar,
        count(*) filter (where a.choice = r.correct_choice) as score
      from multiplayer.members m
      left join multiplayer.responses a
        on a.game_id = m.game_id and a.user_id = m.user_id and a.round <= v_game.current_round
      left join multiplayer.rounds r on r.game_id = a.game_id and r.number = a.round
      where m.game_id = p_game_id
      group by m.user_id, m.name, m.avatar
    ), ranked as (
      select *, rank() over (order by score desc) as rank from scores
    )
    select coalesce(jsonb_agg(jsonb_build_object('name', name, 'avatar', avatar,
      'score', score, 'rank', rank) order by rank, name, user_id), '[]'::jsonb)
    into v_ranking from ranked;

    select jsonb_agg(stats order by number)
    into v_question_stats
    from (
      select r.number, jsonb_build_object(
        'round', r.number, 'correct_choice', r.correct_choice,
        'distribution', jsonb_build_object(
          'A', count(*) filter (where a.choice = 'A'),
          'B', count(*) filter (where a.choice = 'B'),
          'C', count(*) filter (where a.choice = 'C'),
          'D', count(*) filter (where a.choice = 'D')),
        'unanswered', (select count(*) from multiplayer.members where game_id = p_game_id)
          - count(a.choice)
      ) as stats
      from multiplayer.rounds r
      left join multiplayer.responses a on a.game_id = r.game_id and a.round = r.number
      where r.game_id = p_game_id and (v_phase = 'finished' or r.number = v_game.current_round)
      group by r.number, r.correct_choice
    ) per_round;
    v_state := v_state || jsonb_build_object('result',
      ((v_question_stats -> -1) - 'round') || jsonb_build_object('ranking', v_ranking));
    if v_phase = 'finished' then
      v_state := jsonb_set(v_state, '{result,question_stats}', v_question_stats);
    end if;
  end if;
  return v_state;
end;
$$;

create function public.mp_state(p_game_id uuid)
returns jsonb language sql security definer set search_path = pg_catalog as $$
  select multiplayer.snapshot(p_game_id, null, false);
$$;

create function public.mp_projection(p_game_id uuid, p_token text)
returns jsonb language sql security definer set search_path = pg_catalog as $$
  select multiplayer.snapshot(p_game_id, p_token, true);
$$;

create function public.mp_close(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform multiplayer.lock_session(p_game_id, true);
  delete from multiplayer.sessions where id = p_game_id;
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.mp_purge_expired()
returns bigint language sql security definer set search_path = pg_catalog as $$
  with deleted as (delete from multiplayer.sessions where expires_at <= statement_timestamp() returning id)
  select count(*) from deleted;
$$;

revoke all on all tables in schema multiplayer from public, anon, authenticated;
revoke all on all functions in schema multiplayer from public, anon, authenticated;
revoke all on function public.mp_create(text,text,integer,integer,integer), public.mp_join(text,text,text),
  public.mp_state(uuid), public.mp_projection(uuid,text), public.mp_projection_link(uuid),
  public.mp_start(uuid), public.mp_next(uuid,integer), public.mp_answer(uuid,integer,text),
  public.mp_close(uuid), public.mp_purge_expired() from public, anon, authenticated;
grant execute on function public.mp_create(text,text,integer,integer,integer), public.mp_join(text,text,text),
  public.mp_state(uuid), public.mp_projection_link(uuid), public.mp_start(uuid),
  public.mp_next(uuid,integer), public.mp_answer(uuid,integer,text), public.mp_close(uuid) to authenticated;
grant execute on function public.mp_projection(uuid,text) to anon, authenticated;
grant execute on function public.mp_purge_expired() to service_role;
commit;
