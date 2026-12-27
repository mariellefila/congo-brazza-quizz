begin;

alter table multiplayer.sessions add column timed_ranking boolean not null default false;
alter table multiplayer.rounds
  add column started_at timestamptz,
  add column explanation_source text;
alter table multiplayer.responses add column response_time_ms integer check (response_time_ms >= 0);
alter table multiplayer.sessions add column share_host_name boolean not null default false;

create function public.mp_create(
  p_mode text, p_category_id text, p_max_players integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_actor uuid := multiplayer.actor();
  v_game multiplayer.sessions;
  v_count integer;
  v_question_count constant integer := 10;
  v_seconds constant integer := 20;
begin
  if p_mode is null or p_mode not in ('network','room')
    or p_max_players is null
    or (p_mode = 'network' and p_max_players not between 2 and 10)
    or (p_mode = 'room' and p_max_players not between 4 and 200)
    or not exists (select from public.categories where id = p_category_id)
  then raise exception 'MP_INVALID_INPUT'; end if;

  loop
    insert into multiplayer.sessions (code, host_id, mode, category_id, question_count, seconds, max_players, timed_ranking)
    values (upper(left(replace(gen_random_uuid()::text, '-', ''), 10)),
            v_actor, p_mode, p_category_id, v_question_count, v_seconds, p_max_players, true)
    on conflict (code) do nothing returning * into v_game;
    exit when found;
  end loop;

  -- Snapshot the question bank and shuffle each round's choice mapping.
  insert into multiplayer.rounds (game_id, number, question, image, choices, correct_choice, explanation_source)
  select v_game.id, row_number() over (), q.question, q.image, c.choices, c.correct_choice, q.explanation_source
  from (
    select question, image, options, answer, explanation_source
    from (
      select question, image, answer, explanation_source,
        case
          when jsonb_typeof(options) = 'array' then options
          when jsonb_typeof(options) = 'string'
            and pg_input_is_valid(options #>> '{}', 'jsonb')
          then (options #>> '{}')::jsonb
        end as options
      from public.questions
      where category_id = p_category_id
    ) normalized
    where case when jsonb_typeof(options) = 'array' then jsonb_array_length(options) = 4 else false end
      and (select count(distinct value) from jsonb_array_elements(
        case when jsonb_typeof(options) = 'array' then options else '[]'::jsonb end
      ) where jsonb_typeof(value) = 'string' and value <> '""'::jsonb) = 4
      and options @> jsonb_build_array(answer)
    order by random()
    limit v_question_count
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
  if v_count <> v_question_count then raise exception 'MP_NOT_ENOUGH_QUESTIONS'; end if;
  return jsonb_build_object('game_id', v_game.id, 'code', v_game.code);
end;
$$;

-- Older clients can send their original arguments during rollout.
create or replace function public.mp_create(
  p_mode text, p_category_id text, p_question_count integer, p_seconds integer, p_max_players integer
) returns jsonb language sql security definer set search_path = pg_catalog as $$
  select public.mp_create(p_mode, p_category_id, p_max_players);
$$;

create function multiplayer.public_host_name(p_host uuid)
returns text language sql stable set search_path = pg_catalog as $$
  select left(btrim(display_name), 40) from public.players
  where user_id = p_host
    and btrim(display_name) <> '' and display_name !~ '[@[:cntrl:]]';
$$;

create function public.mp_invitation(p_code text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_preview jsonb;
begin
  if p_code is null or p_code !~ '^[A-Fa-f0-9]{10}$' then raise exception 'MP_NOT_FOUND'; end if;
  select jsonb_build_object('mode', s.mode, 'category', c.name,
    'host_name', case when s.share_host_name then multiplayer.public_host_name(s.host_id) end)
  into v_preview
  from multiplayer.sessions s join public.categories c on c.id = s.category_id
  where s.code = upper(p_code) and s.expires_at > clock_timestamp() and not s.finished;
  if not found then raise exception 'MP_NOT_FOUND'; end if;
  return v_preview;
end;
$$;

create function public.mp_share_host_name(p_game_id uuid, p_visible boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
begin
  if v_game.current_round <> 0 then raise exception 'MP_INVALID_PHASE'; end if;
  if p_visible and multiplayer.public_host_name(v_game.host_id) is null then
    raise exception 'MP_NO_PUBLIC_NAME';
  end if;
  update multiplayer.sessions set share_host_name = coalesce(p_visible, false) where id = p_game_id;
  return '{"ok":true}'::jsonb;
end;
$$;

revoke all on function public.mp_share_host_name(uuid,boolean) from public, anon, authenticated;
grant execute on function public.mp_share_host_name(uuid,boolean) to authenticated;

revoke all on function multiplayer.public_host_name(uuid) from public, anon, authenticated;
revoke all on function public.mp_create(text,text,integer), public.mp_create(text,text,integer,integer,integer),
  public.mp_invitation(text) from public, anon, authenticated;
grant execute on function public.mp_create(text,text,integer), public.mp_create(text,text,integer,integer,integer)
  to authenticated;
grant execute on function public.mp_invitation(text) to authenticated;


create or replace function public.mp_join(p_code text, p_name text, p_avatar text default null)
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
    if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or btrim(p_name) ~ '[@[:cntrl:]]'
      or (p_avatar is not null and p_avatar not in ('⭐','🦁','🦋','🌴','🎵'))
    then raise exception 'MP_INVALID_INPUT'; end if;
    if (select count(*) from multiplayer.members where game_id = v_game.id) >= v_game.max_players
    then raise exception 'MP_FULL'; end if;
    insert into multiplayer.members values (v_game.id, v_actor, btrim(p_name), p_avatar);
  end if;
  return jsonb_build_object('game_id', v_game.id, 'code', v_game.code);
end;
$$;

create or replace function public.mp_start(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
  v_start timestamptz;
begin
  if v_game.current_round <> 0 then raise exception 'MP_INVALID_PHASE'; end if;
  if (select count(*) from multiplayer.members where game_id = p_game_id)
      < (case when v_game.mode = 'room' then 4 else 2 end)
  then raise exception 'MP_NOT_ENOUGH_PLAYERS'; end if;
  v_start := clock_timestamp();
  update multiplayer.rounds set started_at = v_start
  where game_id = p_game_id and number = 1 and v_game.timed_ranking;
  update multiplayer.sessions set current_round = 1,
    deadline = v_start + make_interval(secs => v_game.seconds)
  where id = p_game_id;
  return '{"ok":true}'::jsonb;
end;
$$;

create or replace function public.mp_next(p_game_id uuid, p_round integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, true);
  v_start timestamptz;
begin
  if p_round is distinct from v_game.current_round then raise exception 'MP_STALE_ROUND'; end if;
  if v_game.current_round = 0 or v_game.finished or clock_timestamp() < v_game.deadline
  then raise exception 'MP_INVALID_PHASE'; end if;
  if v_game.current_round = v_game.question_count then
    update multiplayer.sessions set finished = true where id = p_game_id;
  else
    v_start := clock_timestamp();
    update multiplayer.rounds set started_at = v_start
    where game_id = p_game_id and number = v_game.current_round + 1 and v_game.timed_ranking;
    update multiplayer.sessions set current_round = current_round + 1,
      deadline = v_start + make_interval(secs => v_game.seconds)
    where id = p_game_id;
  end if;
  return '{"ok":true}'::jsonb;
end;
$$;

create or replace function public.mp_answer(p_game_id uuid, p_round integer, p_choice text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_game multiplayer.sessions := multiplayer.lock_session(p_game_id, false);
  v_actor uuid := auth.uid();
  v_received_at timestamptz := clock_timestamp();
begin
  if not exists (select from multiplayer.members where game_id = p_game_id and user_id = v_actor)
  then raise exception 'MP_FORBIDDEN'; end if;
  if p_round is distinct from v_game.current_round then raise exception 'MP_STALE_ROUND'; end if;
  if v_game.current_round = 0 then raise exception 'MP_INVALID_PHASE'; end if;
  if v_received_at >= v_game.deadline then raise exception 'MP_DEADLINE'; end if;
  if p_choice is null or p_choice not in ('A','B','C','D') then raise exception 'MP_INVALID_INPUT'; end if;
  insert into multiplayer.responses (game_id, round, user_id, choice, response_time_ms)
  select p_game_id, p_round, v_actor, p_choice,
    floor(extract(epoch from (v_received_at - started_at)) * 1000)::integer
  from multiplayer.rounds where game_id = p_game_id and number = p_round
  on conflict do nothing;
  if not found then raise exception 'MP_ALREADY_ANSWERED'; end if;
  return '{"accepted":true}'::jsonb;
end;
$$;

create or replace function multiplayer.snapshot(p_game_id uuid, p_token text, p_projection boolean)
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
  v_player_rank bigint;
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
    'category', (select name from public.categories where id = v_game.category_id),
    'host_name', case when v_phase = 'lobby' and (v_host or v_game.share_host_name)
      then multiplayer.public_host_name(v_game.host_id) end,
    'server_now', v_now, 'deadline', v_game.deadline);
  if v_host then
    v_state := v_state || jsonb_build_object('code', v_game.code, 'share_host_name', v_game.share_host_name);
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
        count(*) filter (where a.choice = r.correct_choice) as score,
        case when v_game.timed_ranking then
          sum(coalesce(a.response_time_ms, v_game.seconds * 1000))
        end as total_time_ms
      from multiplayer.members m
      join multiplayer.rounds r on r.game_id = m.game_id and r.number <= v_game.current_round
      left join multiplayer.responses a
        on a.game_id = r.game_id and a.round = r.number and a.user_id = m.user_id
      where m.game_id = p_game_id
      group by m.user_id, m.name, m.avatar
    ), ranked as (
      select *, rank() over (order by score desc, total_time_ms asc) as rank from scores
    )
    select coalesce(jsonb_agg(jsonb_build_object('name', name, 'avatar', avatar,
      'score', score, 'rank', rank, 'total_time_ms', total_time_ms)
      order by rank, name, user_id), '[]'::jsonb),
      max(rank) filter (where user_id = v_actor)
    into v_ranking, v_player_rank from ranked;

    if not (v_host or p_projection) and v_game.mode = 'network' then
      v_state := v_state || jsonb_build_object('player_rank', v_player_rank,
        'personal_choice', (select choice from multiplayer.responses
          where game_id = p_game_id and round = v_game.current_round and user_id = v_actor));
    end if;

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
      ((v_question_stats -> -1) - 'round') || jsonb_build_object('ranking', v_ranking,
        'explanation_source', v_round.explanation_source));
    if v_phase = 'finished' then
      v_state := jsonb_set(v_state, '{result,question_stats}', v_question_stats);
    end if;
  end if;
  return v_state;
end;
$$;

commit;
