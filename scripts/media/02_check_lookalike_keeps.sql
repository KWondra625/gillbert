-- Staging only: checks media_lookalikes() (01). Adds rows inside a transaction and rolls back,
-- so nothing stays. Every row should say pass = t.
BEGIN;

CREATE TEMP TABLE r (n int, what text, pass boolean) ON COMMIT DROP;

-- Three real media ids to work with (any three; nothing is changed on them)
CREATE TEMP TABLE m ON COMMIT DROP AS SELECT id FROM catch_media ORDER BY id LIMIT 3;

INSERT INTO r SELECT 1, 'list starts empty or works',
  (media_lookalikes('{"action":"list"}')->>'success')::boolean;
INSERT INTO r SELECT 2, 'keep three ids makes 3 pairs',
  (media_lookalikes(jsonb_build_object('action', 'keep', 'mediaIds', (SELECT jsonb_agg(id) FROM m)))->>'kept')::int = 3;
INSERT INTO r SELECT 3, 'keeping again adds none',
  (media_lookalikes(jsonb_build_object('action', 'keep', 'mediaIds', (SELECT jsonb_agg(id) FROM m)))->>'kept')::int = 0;
INSERT INTO r SELECT 4, 'list shows them, smaller id first',
  (SELECT count(*) FROM jsonb_array_elements(media_lookalikes('{"action":"list"}')->'kept') e
    WHERE (e->>0)::int < (e->>1)::int AND (e->>0)::int IN (SELECT id FROM m)) = 3;
INSERT INTO r SELECT 5, 'one id is refused',
  (media_lookalikes(jsonb_build_object('action', 'keep', 'mediaIds', (SELECT jsonb_agg(id) FROM (SELECT id FROM m LIMIT 1) x)))->>'success')::boolean = false;
INSERT INTO r SELECT 6, 'a missing id is refused',
  (media_lookalikes('{"action":"keep","mediaIds":[2147483,2147484]}')->>'success')::boolean = false;
INSERT INTO r SELECT 7, 'text in the ids is refused',
  (media_lookalikes('{"action":"keep","mediaIds":["1; drop table x",2]}')->>'success')::boolean = false;
INSERT INTO r SELECT 8, 'an unknown action is refused',
  (media_lookalikes('{"action":"nope"}')->>'success')::boolean = false;
INSERT INTO r SELECT 9, 'an unknown angler is stored as nobody',
  (media_lookalikes(jsonb_build_object('action', 'keep', 'byAnglerId', 999999,
     'mediaIds', (SELECT jsonb_agg(id) FROM (SELECT id FROM catch_media ORDER BY id OFFSET 3 LIMIT 2) x)))->>'success')::boolean
  AND (SELECT kept_by_angler_id FROM media_lookalike_keeps ORDER BY kept_at DESC, media_id_a DESC LIMIT 1) IS NULL;

SELECT n, what, pass FROM r ORDER BY n;
ROLLBACK;
