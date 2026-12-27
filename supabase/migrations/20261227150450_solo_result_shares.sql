BEGIN;

CREATE TABLE public.solo_result_shares (
  token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id UUID NOT NULL UNIQUE REFERENCES public.solo_games(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  category TEXT NOT NULL,
  correct INT NOT NULL,
  total INT NOT NULL,
  average_seconds NUMERIC NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX solo_result_shares_quota_idx
  ON public.solo_result_shares (player_id, created_at);
ALTER TABLE public.solo_result_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solo_result_shares FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_solo_result_share(
  p_game_id UUID,
  p_first_name TEXT,
  p_consent BOOLEAN
) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  player UUID;
  game public.solo_games%ROWTYPE;
  first_name TEXT := btrim(p_first_name);
  category TEXT;
  answer_count INT;
  correct_count INT;
  average_seconds NUMERIC;
  share_token UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE SQLSTATE 'PT401' USING MESSAGE = 'authentication_required';
  END IF;
  IF p_consent IS DISTINCT FROM TRUE OR first_name IS NULL
    OR char_length(first_name) NOT BETWEEN 1 AND 40
    OR first_name !~ '^[[:alpha:]]+([''’-][[:alpha:]]+)*$'
  THEN
    RAISE SQLSTATE 'PT400' USING MESSAGE = 'invalid_consent_or_first_name';
  END IF;

  -- Serialize quota checks and idempotent retries for the same player.
  SELECT p.id INTO player FROM public.players p WHERE p.user_id = auth.uid() FOR UPDATE;
  SELECT g.* INTO game FROM public.solo_games g WHERE g.id = p_game_id AND g.player_id = player;
  IF NOT FOUND THEN
    RAISE SQLSTATE 'PT404' USING MESSAGE = 'game_not_found';
  END IF;
  SELECT s.token INTO share_token FROM public.solo_result_shares s WHERE s.game_id = game.id;
  IF FOUND THEN RETURN share_token; END IF;

  IF (SELECT count(*) FROM public.solo_result_shares s
      WHERE s.player_id = player AND s.created_at >= now() - interval '1 hour') >= 10 THEN
    RAISE SQLSTATE 'PT429' USING MESSAGE = 'share_limit_reached';
  END IF;

  SELECT c.name INTO category FROM public.categories c WHERE c.slug = game.category_slug;
  IF game.category_slug IN ('random', 'aleatoire') THEN category := 'Aléatoire'; END IF;

  -- Recompute from the answer key. Treat incomplete/unmatched games as unshareable.
  SELECT count(*), count(*) FILTER (WHERE a.selected_option = q.answer), round(avg(a.elapsed_seconds), 1)
    INTO answer_count, correct_count, average_seconds
  FROM public.solo_game_answers a
  JOIN public.questions q ON q.id = a.question_id
  JOIN public.categories c ON c.id = q.category_id
  WHERE a.solo_game_id = game.id
    AND (c.slug = game.category_slug OR game.category_slug IN ('random', 'aleatoire'))
    AND a.question_order BETWEEN 1 AND game.total_questions
    AND a.elapsed_seconds BETWEEN 0 AND 20
    AND (a.selected_option IS NULL OR q.options ? a.selected_option);

  IF category IS NULL OR game.total_questions NOT BETWEEN 1 AND 10
    OR answer_count <> game.total_questions
    OR answer_count IS DISTINCT FROM (
      SELECT count(*) FROM public.solo_game_answers a WHERE a.solo_game_id = game.id
      HAVING count(*) = count(DISTINCT a.question_id) AND count(*) = count(DISTINCT a.question_order)
    )
  THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = 'game_not_verifiable';
  END IF;

  INSERT INTO public.solo_result_shares (game_id, player_id, first_name, category, correct, total, average_seconds)
  VALUES (game.id, player, first_name, category, correct_count, answer_count, average_seconds)
  RETURNING token INTO share_token;
  RETURN share_token;
END;
$$;

CREATE FUNCTION public.read_solo_result_share(p_token UUID)
RETURNS TABLE (first_name TEXT, category TEXT, correct INT, total INT, average_seconds NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.first_name, s.category, s.correct, s.total, s.average_seconds
  FROM public.solo_result_shares s
  WHERE s.token = p_token;
$$;

REVOKE ALL ON FUNCTION public.create_solo_result_share(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_solo_result_share(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_solo_result_share(UUID, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.read_solo_result_share(UUID) TO anon, authenticated;

COMMIT;
