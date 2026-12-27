create or replace function public.mp_create(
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
    from (
      select question, image, answer,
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
