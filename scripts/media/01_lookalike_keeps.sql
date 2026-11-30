-- Media page, Look-alikes tab: remembers the pairs an admin chose to keep ("Keep both"), so they
-- don't come back. The page finds the look-alikes itself, from the media list it already loads
-- (same file name and size; or the same catch, same type, uploaded within 2 minutes, nearly the
-- same size); this table only holds the decisions.
--
-- Run whole, as the database admin, in the Gillbert database. Safe to re-run. Ends with a check
-- row: t | t | 0 on a fresh run.
--
-- media_lookalikes(p jsonb), called by the n8n webhook POST gillbert/catch-media/lookalikes:
--   {"action": "list"}                                   → {success, kept: [[a, b], ...]}
--   {"action": "keep", "mediaIds": [a, b, ...], "byAnglerId": n}
--                                     → remembers every pair among those ids → {success, kept}
-- A pair goes away by itself when either file is deleted (ON DELETE CASCADE).
BEGIN;

CREATE TABLE IF NOT EXISTS media_lookalike_keeps (
    media_id_a INT NOT NULL REFERENCES catch_media(id) ON DELETE CASCADE,
    media_id_b INT NOT NULL REFERENCES catch_media(id) ON DELETE CASCADE,
    kept_by_angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    kept_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (media_id_a, media_id_b),
    CHECK (media_id_a < media_id_b)          -- each pair stored once, smaller id first
);
CREATE INDEX IF NOT EXISTS media_lookalike_keeps_b ON media_lookalike_keeps (media_id_b);

CREATE OR REPLACE FUNCTION media_lookalikes(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_action text := coalesce(p->>'action', '');
  v_ids int[];
  v_by int;
  v_n int;
BEGIN
  IF v_action = 'list' THEN
    RETURN jsonb_build_object('success', true, 'kept',
      coalesce((SELECT jsonb_agg(jsonb_build_array(media_id_a, media_id_b) ORDER BY media_id_a, media_id_b)
                FROM media_lookalike_keeps), '[]'::jsonb));
  END IF;

  IF v_action <> 'keep' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Unknown action.');
  END IF;
  IF jsonb_typeof(p->'mediaIds') IS DISTINCT FROM 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'mediaIds') e WHERE e::text !~ '^\d{1,9}$') THEN
    RETURN jsonb_build_object('success', false, 'message', 'Which files to keep is missing.');
  END IF;
  SELECT array_agg(DISTINCT e::text::int) INTO v_ids FROM jsonb_array_elements(p->'mediaIds') e;
  IF coalesce(array_length(v_ids, 1), 0) NOT BETWEEN 2 AND 20 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Keep needs 2 to 20 files.');
  END IF;
  IF (SELECT count(*) FROM catch_media WHERE id = ANY (v_ids)) <> array_length(v_ids, 1) THEN
    RETURN jsonb_build_object('success', false, 'message', 'One of these files has been deleted. Refresh and try again.');
  END IF;
  v_by := CASE WHEN p->>'byAnglerId' ~ '^\d{1,9}$' THEN (p->>'byAnglerId')::int END;
  IF v_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM anglers WHERE id = v_by) THEN
    v_by := NULL;
  END IF;

  INSERT INTO media_lookalike_keeps (media_id_a, media_id_b, kept_by_angler_id)
  SELECT a, b, v_by FROM unnest(v_ids) a CROSS JOIN unnest(v_ids) b WHERE a < b
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'kept', v_n);
END $$;

-- Same owner as the rest of the database (scripts/roles/gillbert_fullaccess.sql)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gillbert_fullaccess') THEN
    ALTER TABLE media_lookalike_keeps OWNER TO gillbert_fullaccess;
    ALTER FUNCTION media_lookalikes(jsonb) OWNER TO gillbert_fullaccess;
  END IF;
END $$;

COMMIT;

-- Check: table there, function there, kept pairs (0 on a fresh run)
SELECT to_regclass('public.media_lookalike_keeps') IS NOT NULL AS keeps_table,
       to_regprocedure('public.media_lookalikes(jsonb)') IS NOT NULL AS lookalikes_function,
       (SELECT count(*) FROM media_lookalike_keeps) AS kept_pairs;
