-- Preserve the existing snapshot and mark only the caller's row, even in a tie.
-- No identifiers or profile photos are shared.
begin;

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
      || case when not p_projection and not v_host and user_id = v_actor
              then '{"is_self":true}'::jsonb else '{}'::jsonb end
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
