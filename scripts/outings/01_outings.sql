-- Outings: one lake on one day, with the crew's missed flags, who was there, the day's milestones
-- and a crew logbook. Safe to re-run (IF NOT EXISTS / CREATE OR REPLACE). Run as the database
-- admin, in the Gillbert database, after the gear scripts (scripts/gear: flags can name a tip-up,
-- and the save reuses gear_int / gear_clean).
--
-- Catches are not changed. A catch belongs to an outing by its lake and the local day it was
-- caught, so every lake-day with a catch is an outing even before anyone opens it; its row in
-- `outings` is made the first time someone logs something for it (a flag, a milestone, a line).
--
-- The score: a catch already means a flag went up, so only missed flags are logged.
--   fish = the day's catches; flags = fish + missed flags. Per angler the same, with the missed
--   flags marked as theirs. Unmarked missed flags count for the crew only.
--   Only a tracked outing has a score: one someone started ("We're heading out"), logged a missed
--   flag on, or marked a milestone on, on the day itself. Any other lake-day (every day before
--   outings existed, or a catch logged with nobody keeping track) only knows its fish: `tracked`
--   is false and the pages show "3 fish", never "3 for 3". Season scores count tracked outings
--   only; all fish separately.
--
-- Legacy days: `is_legacy` marks an outing row made for a day already past (03_legacy_days.sql
-- makes one for every past lake-day with catches). A past day is fish only until an admin turns
-- on scoring for it ("keep-score", score_kept_at); after that only an admin adds its flags and
-- times, and a flag's time is optional ("7 flags" from memory). Today's flags always get a time.
-- Logbook lines and crew adds are open to anyone on any day.
--
-- Three endpoints, each a single call (request values go over as one bound parameter, $1):
--   outings/get    SELECT outing_get($1::jsonb)     one outing { lakeId, date }, or today's { }
--   outings/list   SELECT outings_list($1::jsonb)   every outing in { from, to }, with season scores
--   outings/save   SELECT outing_save($1::jsonb)    start, flag, milestone, ice, crew, logbook
-- Saves answer {"success": true, "outing": {...}} or {"success": false, "message": "..."} with a
-- message the page can show as is. They never raise for a bad request.
BEGIN;

-- ── Tables ──────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS outings (
    id SERIAL PRIMARY KEY,
    body_of_water_id INT NOT NULL REFERENCES bodies_of_water(id),   -- a lake with outings can't be deleted
    outing_date date NOT NULL,                                       -- the local day (America/Chicago)
    ice_inches numeric(4,1) CHECK (ice_inches >= 0 AND ice_inches < 100),
    started_at TIMESTAMPTZ,                                          -- "We're heading out"
    started_by_angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    shack_up_at TIMESTAMPTZ,
    shack_up_by INT REFERENCES anglers(id) ON DELETE SET NULL,
    lines_in_at TIMESTAMPTZ,
    lines_in_by INT REFERENCES anglers(id) ON DELETE SET NULL,
    last_line_out_at TIMESTAMPTZ,
    last_line_out_by INT REFERENCES anglers(id) ON DELETE SET NULL,
    is_legacy boolean NOT NULL DEFAULT false,                        -- made for a day already past
    score_kept_at TIMESTAMPTZ,                                       -- an admin turned on scoring (past days)
    score_kept_by INT REFERENCES anglers(id) ON DELETE SET NULL,
    created_by_angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT outings_lake_day UNIQUE (body_of_water_id, outing_date)
);
CREATE INDEX IF NOT EXISTS outings_outing_date ON outings (outing_date);
-- Added after the first Staging run (no-ops on a fresh database)
ALTER TABLE outings ADD COLUMN IF NOT EXISTS is_legacy boolean NOT NULL DEFAULT false;
ALTER TABLE outings ADD COLUMN IF NOT EXISTS score_kept_at TIMESTAMPTZ;
ALTER TABLE outings ADD COLUMN IF NOT EXISTS score_kept_by INT REFERENCES anglers(id) ON DELETE SET NULL;

-- Who was out, added by hand ("Add someone"). Anyone with a catch or a flag that day is on the
-- crew anyway; a row here as well does no harm.
CREATE TABLE IF NOT EXISTS outing_anglers (
    outing_id INT NOT NULL REFERENCES outings(id) ON DELETE CASCADE,
    angler_id INT NOT NULL REFERENCES anglers(id) ON DELETE CASCADE,
    added_by_angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (outing_id, angler_id)
);

-- Missed flags ("Flag, no fish"). Whose flag and which tip-up are optional; so is the time on a
-- past day's flag, filled in later by an admin.
CREATE TABLE IF NOT EXISTS outing_flags (
    id SERIAL PRIMARY KEY,
    outing_id INT NOT NULL REFERENCES outings(id) ON DELETE CASCADE,
    flagged_at TIMESTAMPTZ,
    angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    gear_id INT REFERENCES gear(id) ON DELETE SET NULL,
    logged_by_angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE outing_flags ALTER COLUMN flagged_at DROP NOT NULL;
ALTER TABLE outing_flags ALTER COLUMN flagged_at DROP DEFAULT;
CREATE INDEX IF NOT EXISTS outing_flags_outing_id ON outing_flags (outing_id, flagged_at);

-- The crew logbook: short lines about the day, from anyone
CREATE TABLE IF NOT EXISTS outing_logbook_entries (
    id SERIAL PRIMARY KEY,
    outing_id INT NOT NULL REFERENCES outings(id) ON DELETE CASCADE,
    angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,          -- who wrote it
    body text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS outing_logbook_entries_outing_id ON outing_logbook_entries (outing_id, created_at);

-- ── Small helpers ───────────────────────────────────────────────────────────────────────────
-- The crew fishes in Wisconsin: a day is a Central-time day, whatever the server's clock says
CREATE OR REPLACE FUNCTION outing_day(p timestamptz) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT (p AT TIME ZONE 'America/Chicago')::date
$$;

CREATE OR REPLACE FUNCTION outing_today() RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT outing_day(now())
$$;

-- A request's date ('2026-12-13') as a date, or NULL when it isn't one (never raises)
CREATE OR REPLACE FUNCTION outing_date_arg(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF btrim(coalesce(p, '')) !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  RETURN btrim(p)::date;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- A time on the outing's day ('13:20', local) as a timestamp, or NULL when it isn't one
CREATE OR REPLACE FUNCTION outing_time_arg(p_day date, p text) RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
BEGIN
  -- 'HH:MM', 00:00 to 23:59 ('24:00' would land on the next day)
  IF btrim(coalesce(p, '')) !~ '^([01]?\d|2[0-3]):[0-5]\d$' THEN RETURN NULL; END IF;
  RETURN (p_day + btrim(p)::time) AT TIME ZONE 'America/Chicago';
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- Stops a save with a message for the person saving (caught in outing_save)
CREATE OR REPLACE FUNCTION outing_fail(p_message text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'OT001', MESSAGE = p_message;
END $$;

-- ── Which lake-days are outings ─────────────────────────────────────────────────────────────
-- Every lake-day between the two dates with an outing row or an active catch
CREATE OR REPLACE FUNCTION outing_days(p_from date, p_to date)
RETURNS TABLE (lake_id int, day date, outing_id int)
LANGUAGE sql STABLE AS $$
  SELECT x.lake_id, x.day, o.id
  FROM (
    SELECT body_of_water_id, outing_date FROM outings WHERE outing_date BETWEEN p_from AND p_to
    UNION
    SELECT body_of_water_id, outing_day(caught_when) FROM catches
     WHERE status = 'Active' AND caught_when IS NOT NULL
       AND outing_day(caught_when) BETWEEN p_from AND p_to
  ) x (lake_id, day)
  LEFT JOIN outings o ON o.body_of_water_id = x.lake_id AND o.outing_date = x.day
$$;

-- Is the outing being kept score of (see the top): an admin turned scoring on, or, on a day that
-- isn't legacy, it was started or has a missed flag or a milestone
CREATE OR REPLACE FUNCTION outing_tracked(p_outing int) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT o.score_kept_at IS NOT NULL
        OR (NOT o.is_legacy AND (o.started_at IS NOT NULL OR o.started_by_angler_id IS NOT NULL
            OR o.shack_up_at IS NOT NULL OR o.lines_in_at IS NOT NULL OR o.last_line_out_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM outing_flags f WHERE f.outing_id = o.id)))
    FROM outings o WHERE o.id = p_outing), false)
$$;

-- Who was on each outing, and their score: anyone with a catch, a missed flag marked as theirs,
-- or added by hand. `added` says there's a by-hand row (the only kind "remove" takes away).
CREATE OR REPLACE FUNCTION outing_crew(p_from date, p_to date)
RETURNS TABLE (lake_id int, day date, angler_id int, fish int, misses int, added boolean, added_by int)
LANGUAGE sql STABLE AS $$
  WITH d AS (SELECT * FROM outing_days(p_from, p_to)),
  c AS (SELECT d.lake_id, d.day, c.angler_id, count(*)::int AS fish
        FROM d JOIN catches c ON c.body_of_water_id = d.lake_id AND c.status = 'Active'
                             AND c.caught_when IS NOT NULL AND outing_day(c.caught_when) = d.day
        GROUP BY 1, 2, 3),
  f AS (SELECT d.lake_id, d.day, f.angler_id, count(*)::int AS misses
        FROM d JOIN outing_flags f ON f.outing_id = d.outing_id
        WHERE f.angler_id IS NOT NULL
        GROUP BY 1, 2, 3),
  a AS (SELECT d.lake_id, d.day, oa.angler_id, oa.added_by_angler_id
        FROM d JOIN outing_anglers oa ON oa.outing_id = d.outing_id),
  ids AS (SELECT c.lake_id, c.day, c.angler_id FROM c
          UNION SELECT f.lake_id, f.day, f.angler_id FROM f
          UNION SELECT a.lake_id, a.day, a.angler_id FROM a)
  SELECT ids.lake_id, ids.day, ids.angler_id, coalesce(c.fish, 0), coalesce(f.misses, 0),
         a.angler_id IS NOT NULL, a.added_by_angler_id
  FROM ids
  LEFT JOIN c ON c.lake_id = ids.lake_id AND c.day = ids.day AND c.angler_id = ids.angler_id
  LEFT JOIN f ON f.lake_id = ids.lake_id AND f.day = ids.day AND f.angler_id = ids.angler_id
  LEFT JOIN a ON a.lake_id = ids.lake_id AND a.day = ids.day AND a.angler_id = ids.angler_id
$$;

-- ── One outing ──────────────────────────────────────────────────────────────────────────────
-- Everything the outing page and the home card show, for one lake on one day. A lake-day with
-- nothing logged yet answers exists: false with empty lists (the page can still start it).
CREATE OR REPLACE FUNCTION outing_detail(p_lake int, p_day date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
WITH o AS (SELECT * FROM outings WHERE body_of_water_id = p_lake AND outing_date = p_day),
ca AS (
  SELECT c.id, c.catch_number, c.caught_when, c.angler_id, a.display_name AS angler_name,
         coalesce(fs.display_name_override, fs.name) AS species, c.length_in_inches,
         g.display_name AS tip_up, b.name AS bait, ph.thumbnail_url, ph.read_url, ph.n AS photos
  FROM catches c
  JOIN anglers a ON a.id = c.angler_id
  JOIN fish_species fs ON fs.id = c.fish_species_id
  LEFT JOIN gear_setups s ON s.id = c.gear_setup_id
  LEFT JOIN gear g ON g.id = s.gear_id
  LEFT JOIN gear_options b ON b.id = c.bait_option_id
  -- The catch's first finished photo that browsers can show (not HEIC), and how many it has
  LEFT JOIN LATERAL (
    SELECT (array_agg(m.thumbnail_url ORDER BY m.id))[1] AS thumbnail_url,
           (array_agg(m.read_url ORDER BY m.id))[1] AS read_url, count(*) AS n
    FROM catch_media m
    WHERE m.catch_id = c.id AND m.media_type = 'Photo' AND m.status = 'complete'
      AND m.content_type <> 'image/heic'
  ) ph ON true
  WHERE c.body_of_water_id = p_lake AND c.status = 'Active'
    AND c.caught_when IS NOT NULL AND outing_day(c.caught_when) = p_day
),
fl AS (
  SELECT f.*, a.display_name AS angler_name, g.display_name AS tip_up, lb.display_name AS logged_by_name
  FROM outing_flags f
  JOIN o ON o.id = f.outing_id
  LEFT JOIN anglers a ON a.id = f.angler_id
  LEFT JOIN gear g ON g.id = f.gear_id
  LEFT JOIN anglers lb ON lb.id = f.logged_by_angler_id
),
crew AS (
  SELECT cr.*, a.display_name AS name
  FROM outing_crew(p_day, p_day) cr
  JOIN anglers a ON a.id = cr.angler_id
  WHERE cr.lake_id = p_lake
),
times AS (
  SELECT min(t) AS first_at, max(t) AS last_at FROM (
    SELECT caught_when AS t FROM ca
    UNION ALL SELECT flagged_at FROM fl
    UNION ALL SELECT unnest(ARRAY[o.started_at, o.shack_up_at, o.lines_in_at, o.last_line_out_at]) FROM o
  ) x
)
SELECT jsonb_build_object(
  'lakeId', w.id,
  'lakeName', w.name,
  'date', p_day,
  'today', p_day = outing_today(),
  'exists', EXISTS (SELECT 1 FROM o) OR EXISTS (SELECT 1 FROM ca),
  'id', (SELECT id FROM o),
  'createdById', (SELECT created_by_angler_id FROM o),
  'tracked', outing_tracked((SELECT id FROM o)),
  -- No row for a past day is legacy too (the backfill hasn't reached it, or a catch came in late)
  'isLegacy', coalesce((SELECT is_legacy FROM o), p_day < outing_today()),
  'scoreKeptAt', (SELECT score_kept_at FROM o),
  'scoreKeptByName', (SELECT a.display_name FROM o JOIN anglers a ON a.id = o.score_kept_by),
  'iceInches', (SELECT ice_inches FROM o),
  'startedAt', (SELECT started_at FROM o),
  'firstAt', (SELECT first_at FROM times),
  'lastAt', (SELECT last_at FROM times),
  'milestones', (SELECT jsonb_build_array(
      jsonb_build_object('key', 'shackUp', 'at', o.shack_up_at, 'byId', o.shack_up_by,
                         'byName', (SELECT display_name FROM anglers WHERE id = o.shack_up_by)),
      jsonb_build_object('key', 'linesIn', 'at', o.lines_in_at, 'byId', o.lines_in_by,
                         'byName', (SELECT display_name FROM anglers WHERE id = o.lines_in_by)),
      jsonb_build_object('key', 'lastLineOut', 'at', o.last_line_out_at, 'byId', o.last_line_out_by,
                         'byName', (SELECT display_name FROM anglers WHERE id = o.last_line_out_by)))
    FROM o),
  'score', jsonb_build_object(
      'fish', (SELECT count(*) FROM ca),
      'misses', (SELECT count(*) FROM fl),
      'flags', (SELECT count(*) FROM ca) + (SELECT count(*) FROM fl)),
  'unassignedMisses', (SELECT count(*) FROM fl WHERE angler_id IS NULL),
  'crew', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'anglerId', angler_id, 'name', name, 'fish', fish, 'misses', misses, 'flags', fish + misses,
      'added', added, 'addedById', added_by)
      ORDER BY fish DESC, fish + misses DESC, lower(name)) FROM crew), '[]'::jsonb),
  'catches', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'catchNumber', catch_number, 'at', caught_when, 'anglerId', angler_id,
      'anglerName', angler_name, 'species', species, 'length', length_in_inches,
      'tipUp', tip_up, 'bait', bait, 'photos', photos,
      'thumbnailUrl', coalesce(thumbnail_url, read_url), 'photoUrl', read_url)
      ORDER BY caught_when, id) FROM ca), '[]'::jsonb),
  'flags', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'at', flagged_at, 'anglerId', angler_id, 'anglerName', angler_name,
      'gearId', gear_id, 'tipUp', tip_up, 'loggedById', logged_by_angler_id, 'loggedByName', logged_by_name)
      ORDER BY flagged_at NULLS LAST, id) FROM fl), '[]'::jsonb),
  'logbook', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'anglerId', e.angler_id, 'anglerName', a.display_name, 'text', e.body,
      'at', e.created_at, 'edited', e.updated_at > e.created_at + interval '1 minute')
      ORDER BY e.created_at, e.id)
    FROM outing_logbook_entries e JOIN o ON o.id = e.outing_id
    LEFT JOIN anglers a ON a.id = e.angler_id), '[]'::jsonb)
)
FROM bodies_of_water w
WHERE w.id = p_lake
$$;

-- ── outings/get ─────────────────────────────────────────────────────────────────────────────
-- { lakeId, date }: that outing. { } or { date }: that day's outings (today by default) for the
-- home card: { today, date, outings: [{ lakeId, lakeName }], outing: the latest one or null }.
CREATE OR REPLACE FUNCTION outing_get(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_lake int := gear_int(p->>'lakeId');
  v_day  date := coalesce(outing_date_arg(p->>'date'), outing_today());
  v_pick int;
  v_list jsonb;
BEGIN
  IF jsonb_typeof(p) <> 'object' THEN p := '{}'::jsonb; END IF;
  IF v_lake IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM bodies_of_water WHERE id = v_lake) THEN
      RETURN jsonb_build_object('success', false, 'message', 'That lake isn''t in Gillbert.');
    END IF;
    RETURN jsonb_build_object('success', true, 'outing', outing_detail(v_lake, v_day));
  END IF;
  -- The day's outings, the one with the latest activity first
  WITH d AS (
    SELECT dd.lake_id, w.name,
           greatest((SELECT max(c.caught_when) FROM catches c
                      WHERE c.body_of_water_id = dd.lake_id AND c.status = 'Active'
                        AND c.caught_when IS NOT NULL AND outing_day(c.caught_when) = v_day),
                    (SELECT max(f.flagged_at) FROM outing_flags f WHERE f.outing_id = dd.outing_id),
                    (SELECT greatest(o.started_at, o.shack_up_at, o.lines_in_at, o.last_line_out_at, o.created_at)
                       FROM outings o WHERE o.id = dd.outing_id)) AS last_at
    FROM outing_days(v_day, v_day) dd JOIN bodies_of_water w ON w.id = dd.lake_id
  )
  SELECT jsonb_agg(jsonb_build_object('lakeId', lake_id, 'lakeName', name) ORDER BY last_at DESC NULLS LAST, lower(name)),
         (array_agg(lake_id ORDER BY last_at DESC NULLS LAST, lower(name)))[1]
    INTO v_list, v_pick
  FROM d;
  RETURN jsonb_build_object('success', true, 'date', v_day, 'today', v_day = outing_today(),
    'outings', coalesce(v_list, '[]'::jsonb),
    'outing', CASE WHEN v_pick IS NULL THEN NULL ELSE outing_detail(v_pick, v_day) END);
END $$;

-- ── outings/list ────────────────────────────────────────────────────────────────────────────
-- { from, to } (either may be left out: all time). Newest first:
-- { outings: [{ ..., tracked }], totals: { outings, lakes, fish, flags, trackedOutings, trackedFish, trackedFlags },
--   anglers: [{ anglerId, name, fish, flags, outings, trackedOutings, trackedFish, trackedFlags }] }
CREATE OR REPLACE FUNCTION outings_list(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE AS $$
WITH args AS (
  SELECT coalesce(outing_date_arg(CASE WHEN jsonb_typeof(p) = 'object' THEN p->>'from' END), date '1900-01-01') AS f,
         coalesce(outing_date_arg(CASE WHEN jsonb_typeof(p) = 'object' THEN p->>'to' END), date '2999-12-31') AS t
),
d AS (SELECT dd.* FROM args, outing_days(args.f, args.t) dd),
cr AS (SELECT cr.*, a.display_name AS name
       FROM args, outing_crew(args.f, args.t) cr JOIN anglers a ON a.id = cr.angler_id),
ca AS (SELECT d.lake_id, d.day, c.id, c.catch_number, c.caught_when, c.length_in_inches,
              a.display_name AS angler_name, coalesce(fs.display_name_override, fs.name) AS species
       FROM d JOIN catches c ON c.body_of_water_id = d.lake_id AND c.status = 'Active'
                            AND c.caught_when IS NOT NULL AND outing_day(c.caught_when) = d.day
       JOIN anglers a ON a.id = c.angler_id
       JOIN fish_species fs ON fs.id = c.fish_species_id),
fl AS (SELECT d.lake_id, d.day, f.flagged_at FROM d JOIN outing_flags f ON f.outing_id = d.outing_id),
one AS (
  SELECT d.lake_id, d.day, w.name AS lake_name, d.outing_id, outing_tracked(d.outing_id) AS tracked,
    (SELECT count(*) FROM ca WHERE ca.lake_id = d.lake_id AND ca.day = d.day) AS fish,
    (SELECT count(*) FROM fl WHERE fl.lake_id = d.lake_id AND fl.day = d.day) AS misses,
    (SELECT jsonb_agg(cr.name ORDER BY cr.fish DESC, lower(cr.name)) FROM cr
      WHERE cr.lake_id = d.lake_id AND cr.day = d.day) AS crew,
    (SELECT min(t) FROM (SELECT ca.caught_when FROM ca WHERE ca.lake_id = d.lake_id AND ca.day = d.day
                         UNION ALL SELECT fl.flagged_at FROM fl WHERE fl.lake_id = d.lake_id AND fl.day = d.day
                         UNION ALL SELECT unnest(ARRAY[o.started_at, o.shack_up_at, o.lines_in_at, o.last_line_out_at])
                           FROM outings o WHERE o.id = d.outing_id) x(t)) AS first_at,
    (SELECT max(t) FROM (SELECT ca.caught_when FROM ca WHERE ca.lake_id = d.lake_id AND ca.day = d.day
                         UNION ALL SELECT fl.flagged_at FROM fl WHERE fl.lake_id = d.lake_id AND fl.day = d.day
                         UNION ALL SELECT unnest(ARRAY[o.started_at, o.shack_up_at, o.lines_in_at, o.last_line_out_at])
                           FROM outings o WHERE o.id = d.outing_id) x(t)) AS last_at,
    (SELECT jsonb_build_object('length', ca.length_in_inches, 'species', ca.species,
                               'anglerName', ca.angler_name, 'catchNumber', ca.catch_number)
       FROM ca WHERE ca.lake_id = d.lake_id AND ca.day = d.day AND ca.length_in_inches IS NOT NULL
       ORDER BY ca.length_in_inches DESC, ca.id LIMIT 1) AS biggest,
    (SELECT jsonb_build_object('text', e.body, 'anglerName', a.display_name)
       FROM outing_logbook_entries e LEFT JOIN anglers a ON a.id = e.angler_id
       WHERE e.outing_id = d.outing_id ORDER BY e.created_at, e.id LIMIT 1) AS first_line,
    (SELECT count(*) FROM outing_logbook_entries e WHERE e.outing_id = d.outing_id) AS lines
  FROM d JOIN bodies_of_water w ON w.id = d.lake_id
)
SELECT jsonb_build_object(
  'success', true,
  'from', CASE WHEN (SELECT f FROM args) > date '1900-01-01' THEN (SELECT f FROM args) END,
  'to', CASE WHEN (SELECT t FROM args) < date '2999-12-31' THEN (SELECT t FROM args) END,
  'outings', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'lakeId', lake_id, 'lakeName', lake_name, 'date', day, 'id', outing_id, 'tracked', tracked,
      'fish', fish, 'misses', misses, 'flags', fish + misses, 'crew', coalesce(crew, '[]'::jsonb),
      'firstAt', first_at, 'lastAt', last_at, 'biggest', biggest, 'firstLine', first_line, 'lines', lines)
      ORDER BY day DESC, last_at DESC NULLS LAST, lower(lake_name)) FROM one), '[]'::jsonb),
  'totals', jsonb_build_object(
      'outings', (SELECT count(*) FROM one),
      'lakes', (SELECT count(DISTINCT lake_id) FROM one),
      'fish', (SELECT coalesce(sum(fish), 0) FROM one),
      'misses', (SELECT coalesce(sum(misses), 0) FROM one),
      'flags', (SELECT coalesce(sum(fish + misses), 0) FROM one),
      'trackedOutings', (SELECT count(*) FROM one WHERE tracked),
      'trackedFish', (SELECT coalesce(sum(fish), 0) FROM one WHERE tracked),
      'trackedFlags', (SELECT coalesce(sum(fish + misses), 0) FROM one WHERE tracked)),
  'anglers', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'anglerId', angler_id, 'name', name, 'fish', fish, 'misses', misses, 'flags', fish + misses,
      'outings', outings, 'trackedOutings', t_outings, 'trackedFish', t_fish, 'trackedFlags', t_flags)
      ORDER BY t_fish DESC, t_flags DESC, fish DESC, lower(name))
    FROM (SELECT cr.angler_id, cr.name, sum(cr.fish)::int AS fish, sum(cr.misses)::int AS misses,
                 count(*)::int AS outings,
                 (count(*) FILTER (WHERE one.tracked))::int AS t_outings,
                 coalesce(sum(cr.fish) FILTER (WHERE one.tracked), 0)::int AS t_fish,
                 coalesce(sum(cr.fish + cr.misses) FILTER (WHERE one.tracked), 0)::int AS t_flags
          FROM cr JOIN one ON one.lake_id = cr.lake_id AND one.day = cr.day
          GROUP BY cr.angler_id, cr.name) x), '[]'::jsonb)
)
$$;

-- ── outings/save ────────────────────────────────────────────────────────────────────────────
-- Body: { action, lakeId, date (default today), byAnglerId, admin, ... } where action is
--   start                                    "We're heading out": opens the outing, puts you on the crew
--   flag        { anglerId?, gearId?, time?, count? }  a missed flag (now, or at 'HH:MM'); a past day:
--                                              admin only, scoring on, time optional, count up to 50
--   flag-edit   { flagId, anglerId?, gearId?, time? }  whose / which tip-up / when (its logger, or an admin)
--   unflag      { flagId }                     undo                           (whoever logged it, or an admin)
--   milestone   { key, time?, clear? }         shackUp / linesIn / lastLineOut; change or clear: whoever set it,
--                                              or an admin; a past day: admin only, scoring on
--   delete      { }                          the outing (never its catches): an admin, or whoever started
--                                              it while nothing else is on it
--   keep-score  { clear? }                     a past day: an admin turns its scoring on (or off, with no flags)
--   ice         { iceInches }                  blank clears it
--   crew-add    { anglerId }
--   crew-remove { anglerId }                   a by-hand add: that angler, whoever added them, or an admin
--   note-add    { text }
--   note-edit   { noteId, text }               its author, or an admin
--   note-delete { noteId }                     its author, or an admin
-- admin: true is the page's admin gate, as on the gear pages. Every save but an admin's needs
-- byAnglerId (who's holding the phone). Answers { success, outing (the whole outing, fresh), id? }.
CREATE OR REPLACE FUNCTION outing_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_action text;
  v_lake   int;
  v_day    date;
  v_today  date := outing_today();
  v_by     int;
  v_admin  boolean;
  v_id     int;
  v_new_id int;
  v_angler int;
  v_gear   int;
  v_at     timestamptz;
  v_text   text;
  v_owner  int;
  v_key    text;
  v_num    numeric;
  v_count  int;
  v_past   boolean;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    PERFORM outing_fail('Nothing to save.');
  END IF;
  v_action := p->>'action';
  v_lake   := gear_int(p->>'lakeId');
  v_by     := gear_int(p->>'byAnglerId');
  v_admin  := coalesce(p->>'admin', '') = 'true';
  v_day    := CASE WHEN nullif(btrim(coalesce(p->>'date', '')), '') IS NULL THEN v_today
                   ELSE outing_date_arg(p->>'date') END;

  IF v_action IS NULL OR v_action NOT IN ('start', 'flag', 'flag-edit', 'unflag', 'milestone', 'ice',
      'crew-add', 'crew-remove', 'note-add', 'note-edit', 'note-delete', 'keep-score', 'delete') THEN
    PERFORM outing_fail('Unknown change.');
  END IF;
  IF v_day IS NULL THEN PERFORM outing_fail('That date isn''t a date.'); END IF;
  IF v_day > v_today THEN PERFORM outing_fail('That day hasn''t happened yet.'); END IF;
  IF v_day < date '2000-01-01' THEN PERFORM outing_fail('That date is too far back.'); END IF;
  IF v_lake IS NULL OR NOT EXISTS (SELECT 1 FROM bodies_of_water WHERE id = v_lake) THEN
    PERFORM outing_fail('Pick a lake first.');
  END IF;
  IF v_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM anglers WHERE id = v_by) THEN
    PERFORM outing_fail('Gillbert doesn''t know who you are. Pick your name and try again.');
  END IF;
  IF v_by IS NULL AND NOT v_admin THEN
    PERFORM outing_fail('Pick who you are first.');
  END IF;
  v_past := v_day < v_today;
  IF v_action = 'start' AND v_past THEN PERFORM outing_fail('Heading out is for today.'); END IF;
  IF v_action = 'keep-score' AND NOT v_admin THEN PERFORM outing_fail('Only an admin can turn on scoring for a day.'); END IF;
  IF v_action = 'keep-score' AND NOT v_past THEN PERFORM outing_fail('Today keeps score by itself.'); END IF;

  -- Find or open the outing (a lake-day with only catches so far gets its row now)
  SELECT id INTO v_id FROM outings WHERE body_of_water_id = v_lake AND outing_date = v_day;
  IF v_id IS NULL THEN
    IF v_action IN ('flag-edit', 'unflag', 'note-edit', 'note-delete', 'crew-remove', 'delete')
       OR (v_action = 'keep-score' AND coalesce(p->>'clear', '') = 'true') THEN
      PERFORM outing_fail('That isn''t there any more. Refresh to see the latest.');
    END IF;
    IF v_action = 'start' AND EXISTS (SELECT 1 FROM bodies_of_water WHERE id = v_lake AND status = 'Inactive') THEN
      PERFORM outing_fail('That lake is marked inactive.');
    END IF;
    INSERT INTO outings (body_of_water_id, outing_date, created_by_angler_id, is_legacy)
    VALUES (v_lake, v_day, v_by, v_past)
    ON CONFLICT (body_of_water_id, outing_date) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN   -- someone else opened it a moment ago
      SELECT id INTO v_id FROM outings WHERE body_of_water_id = v_lake AND outing_date = v_day;
    END IF;
  END IF;
  -- One save at a time per outing: two phones can't both pass a check and overwrite each other,
  -- and a delete can't race a line being added
  PERFORM 1 FROM outings WHERE id = v_id FOR UPDATE;

  -- Optional "time" ('13:20'); today it's now when left out, a past day can leave it out
  v_at := outing_time_arg(v_day, p->>'time');
  IF v_at IS NULL THEN
    IF nullif(btrim(coalesce(p->>'time', '')), '') IS NOT NULL THEN PERFORM outing_fail('That time isn''t a time.'); END IF;
    v_at := CASE WHEN v_day = v_today THEN now() END;
  END IF;

  -- A past day's score: only an admin adds to it, and only once scoring is on for that day
  IF v_past AND (v_action = 'flag' OR (v_action = 'milestone' AND coalesce(p->>'clear', '') <> 'true')) THEN
    IF NOT v_admin THEN PERFORM outing_fail('Only an admin can add flags or times to a past day.'); END IF;
    IF NOT outing_tracked(v_id) THEN PERFORM outing_fail('Turn on scoring for this day first.'); END IF;
  END IF;

  CASE v_action
  WHEN 'start' THEN
    UPDATE outings SET started_at = coalesce(started_at, CASE WHEN v_day = v_today THEN now() END),
                       started_by_angler_id = coalesce(started_by_angler_id, v_by), updated_at = now()
     WHERE id = v_id;
    IF v_by IS NOT NULL THEN
      INSERT INTO outing_anglers (outing_id, angler_id, added_by_angler_id) VALUES (v_id, v_by, v_by)
      ON CONFLICT DO NOTHING;
    END IF;

  WHEN 'delete' THEN
    -- The outing goes with its flags, crew adds, times and logbook; the day's catches never do
    -- (a lake-day with catches stays, fish only). Whoever started it can delete it only while
    -- nothing else is on it: tapped the wrong lake by mistake
    IF NOT v_admin THEN
      IF v_by IS NULL OR v_by IS DISTINCT FROM (SELECT created_by_angler_id FROM outings WHERE id = v_id) THEN
        PERFORM outing_fail('Only whoever started this outing (or an admin) can delete it.');
      END IF;
      IF EXISTS (SELECT 1 FROM outing_flags WHERE outing_id = v_id)
         OR EXISTS (SELECT 1 FROM outing_logbook_entries WHERE outing_id = v_id)
         OR EXISTS (SELECT 1 FROM outing_anglers WHERE outing_id = v_id AND angler_id <> v_by)
         OR EXISTS (SELECT 1 FROM outings WHERE id = v_id AND (shack_up_at IS NOT NULL OR lines_in_at IS NOT NULL
                      OR last_line_out_at IS NOT NULL OR ice_inches IS NOT NULL OR score_kept_at IS NOT NULL))
         OR EXISTS (SELECT 1 FROM catches c WHERE c.body_of_water_id = v_lake AND c.status = 'Active'
                      AND c.caught_when IS NOT NULL AND outing_day(c.caught_when) = v_day) THEN
        PERFORM outing_fail('Things have been logged on this outing, so only an admin can delete it now.');
      END IF;
    END IF;
    DELETE FROM outings WHERE id = v_id;

  WHEN 'keep-score' THEN
    IF coalesce(p->>'clear', '') = 'true' THEN
      IF EXISTS (SELECT 1 FROM outing_flags WHERE outing_id = v_id) THEN
        PERFORM outing_fail('Undo this day''s missed flags first.');
      END IF;
      IF EXISTS (SELECT 1 FROM outings WHERE id = v_id
                   AND (shack_up_at IS NOT NULL OR lines_in_at IS NOT NULL OR last_line_out_at IS NOT NULL)) THEN
        PERFORM outing_fail('Clear this day''s times first.');
      END IF;
      UPDATE outings SET score_kept_at = NULL, score_kept_by = NULL, updated_at = now() WHERE id = v_id;
    ELSE
      UPDATE outings SET score_kept_at = coalesce(score_kept_at, now()), score_kept_by = coalesce(score_kept_by, v_by),
                         updated_at = now() WHERE id = v_id;
    END IF;

  WHEN 'flag' THEN
    -- Several at once (a past day, no time): "7 flags" from memory
    v_count := coalesce(gear_int(p->>'count'), 1);
    IF v_count < 1 OR v_count > 50 THEN PERFORM outing_fail('Between 1 and 50 flags at a time.'); END IF;
    IF v_count > 1 AND v_at IS NOT NULL THEN PERFORM outing_fail('Several flags at once can''t share a time.'); END IF;
    v_angler := gear_int(p->>'anglerId');
    v_gear := gear_int(p->>'gearId');
    IF v_angler IS NOT NULL AND NOT EXISTS (SELECT 1 FROM anglers WHERE id = v_angler) THEN
      PERFORM outing_fail('That angler isn''t in Gillbert.');
    END IF;
    IF v_gear IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gear WHERE id = v_gear) THEN
      PERFORM outing_fail('That tip-up isn''t in Gillbert.');
    END IF;
    INSERT INTO outing_flags (outing_id, flagged_at, angler_id, gear_id, logged_by_angler_id)
    SELECT v_id, v_at, v_angler, v_gear, v_by FROM generate_series(1, v_count);
    SELECT max(id) INTO v_new_id FROM outing_flags WHERE outing_id = v_id;

  WHEN 'flag-edit', 'unflag' THEN
    SELECT logged_by_angler_id INTO v_owner FROM outing_flags
     WHERE id = gear_int(p->>'flagId') AND outing_id = v_id;
    IF NOT FOUND THEN PERFORM outing_fail('That flag isn''t there any more. Refresh to see the latest.'); END IF;
    IF NOT v_admin AND v_owner IS DISTINCT FROM v_by THEN
      PERFORM outing_fail('Only whoever logged that flag (or an admin) can change it.');
    END IF;
    IF v_action = 'unflag' THEN
      DELETE FROM outing_flags WHERE id = gear_int(p->>'flagId');
    ELSE
      v_angler := gear_int(p->>'anglerId');
      v_gear := gear_int(p->>'gearId');
      IF v_angler IS NOT NULL AND NOT EXISTS (SELECT 1 FROM anglers WHERE id = v_angler) THEN
        PERFORM outing_fail('That angler isn''t in Gillbert.');
      END IF;
      IF v_gear IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gear WHERE id = v_gear) THEN
        PERFORM outing_fail('That tip-up isn''t in Gillbert.');
      END IF;
      -- Only what was sent changes: a key left out keeps its value, an explicit null clears it
      IF p ? 'anglerId' THEN
        UPDATE outing_flags SET angler_id = v_angler WHERE id = gear_int(p->>'flagId');
      END IF;
      IF p ? 'gearId' THEN
        UPDATE outing_flags SET gear_id = v_gear WHERE id = gear_int(p->>'flagId');
      END IF;
      -- A new time: today's flag needs one; a past day's can be blank
      IF p ? 'time' THEN
        IF NOT v_past AND nullif(btrim(coalesce(p->>'time', '')), '') IS NULL THEN
          PERFORM outing_fail('What time was the flag?');
        END IF;
        UPDATE outing_flags SET flagged_at = v_at WHERE id = gear_int(p->>'flagId');
      END IF;
    END IF;

  WHEN 'milestone' THEN
    v_key := p->>'key';
    IF v_key IS NULL OR v_key NOT IN ('shackUp', 'linesIn', 'lastLineOut') THEN
      PERFORM outing_fail('Unknown milestone.');
    END IF;
    EXECUTE format('SELECT %I FROM outings WHERE id = $1',
                   CASE v_key WHEN 'shackUp' THEN 'shack_up_by' WHEN 'linesIn' THEN 'lines_in_by' ELSE 'last_line_out_by' END)
      INTO v_owner USING v_id;
    EXECUTE format('SELECT %I IS NOT NULL FROM outings WHERE id = $1',
                   CASE v_key WHEN 'shackUp' THEN 'shack_up_at' WHEN 'linesIn' THEN 'lines_in_at' ELSE 'last_line_out_at' END)
      INTO v_text USING v_id;
    IF coalesce(p->>'clear', '') = 'true' THEN
      IF NOT v_admin AND v_owner IS DISTINCT FROM v_by THEN
        PERFORM outing_fail('Only whoever set that time (or an admin) can clear it.');
      END IF;
      v_at := NULL;
      v_by := NULL;
    ELSIF v_at IS NULL THEN
      PERFORM outing_fail('What time was it?');
    ELSIF v_text = 'true' AND NOT v_admin AND v_owner IS DISTINCT FROM v_by THEN
      PERFORM outing_fail('Only whoever set that time (or an admin) can change it.');
    END IF;
    -- Column names come from the fixed list above, never from the request
    EXECUTE format('UPDATE outings SET %I = $1, %I = $2, updated_at = now() WHERE id = $3',
                   CASE v_key WHEN 'shackUp' THEN 'shack_up_at' WHEN 'linesIn' THEN 'lines_in_at' ELSE 'last_line_out_at' END,
                   CASE v_key WHEN 'shackUp' THEN 'shack_up_by' WHEN 'linesIn' THEN 'lines_in_by' ELSE 'last_line_out_by' END)
      USING v_at, v_by, v_id;

  WHEN 'ice' THEN
    v_text := btrim(coalesce(p->>'iceInches', ''));
    IF v_text = '' THEN
      v_num := NULL;
    ELSIF v_text ~ '^\d{1,2}(\.\d)?$' THEN
      v_num := v_text::numeric;
    ELSE
      PERFORM outing_fail('Ice is in inches, like 14 or 14.5.');
    END IF;
    UPDATE outings SET ice_inches = v_num, updated_at = now() WHERE id = v_id;

  WHEN 'crew-add' THEN
    v_angler := gear_int(p->>'anglerId');
    IF v_angler IS NULL OR NOT EXISTS (SELECT 1 FROM anglers WHERE id = v_angler) THEN
      PERFORM outing_fail('Pick someone to add.');
    END IF;
    INSERT INTO outing_anglers (outing_id, angler_id, added_by_angler_id) VALUES (v_id, v_angler, v_by)
    ON CONFLICT DO NOTHING;

  WHEN 'crew-remove' THEN
    v_angler := gear_int(p->>'anglerId');
    SELECT added_by_angler_id INTO v_owner FROM outing_anglers WHERE outing_id = v_id AND angler_id = v_angler;
    IF NOT FOUND THEN PERFORM outing_fail('They weren''t added by hand, so there''s nothing to remove.'); END IF;
    IF NOT v_admin AND v_by IS DISTINCT FROM v_angler AND v_by IS DISTINCT FROM v_owner THEN
      PERFORM outing_fail('Only they, whoever added them, or an admin can take them off.');
    END IF;
    DELETE FROM outing_anglers WHERE outing_id = v_id AND angler_id = v_angler;

  WHEN 'note-add', 'note-edit' THEN
    v_text := btrim(coalesce(p->>'text', ''));
    IF v_text = '' THEN PERFORM outing_fail('Write something first.'); END IF;
    IF length(v_text) > 1000 THEN PERFORM outing_fail('That''s a long one: 1,000 characters at most.'); END IF;
    IF v_action = 'note-add' THEN
      IF v_by IS NULL THEN PERFORM outing_fail('Pick who you are first, so the line has a name on it.'); END IF;
      INSERT INTO outing_logbook_entries (outing_id, angler_id, body) VALUES (v_id, v_by, v_text)
      RETURNING id INTO v_new_id;
    ELSE
      SELECT angler_id INTO v_owner FROM outing_logbook_entries WHERE id = gear_int(p->>'noteId') AND outing_id = v_id;
      IF NOT FOUND THEN PERFORM outing_fail('That line isn''t there any more. Refresh to see the latest.'); END IF;
      IF NOT v_admin AND v_owner IS DISTINCT FROM v_by THEN
        PERFORM outing_fail('Only whoever wrote that line (or an admin) can change it.');
      END IF;
      UPDATE outing_logbook_entries SET body = v_text, updated_at = now() WHERE id = gear_int(p->>'noteId');
    END IF;

  WHEN 'note-delete' THEN
    SELECT angler_id INTO v_owner FROM outing_logbook_entries WHERE id = gear_int(p->>'noteId') AND outing_id = v_id;
    IF NOT FOUND THEN PERFORM outing_fail('That line isn''t there any more. Refresh to see the latest.'); END IF;
    IF NOT v_admin AND v_owner IS DISTINCT FROM v_by THEN
      PERFORM outing_fail('Only whoever wrote that line (or an admin) can delete it.');
    END IF;
    DELETE FROM outing_logbook_entries WHERE id = gear_int(p->>'noteId');
  END CASE;

  RETURN jsonb_build_object('success', true, 'id', v_new_id, 'outing', outing_detail(v_lake, v_day));
EXCEPTION
  WHEN SQLSTATE 'OT001' THEN
    RETURN jsonb_build_object('success', false, 'message', SQLERRM);
END $$;

-- Same owner as the rest of the database (scripts/roles/gillbert_fullaccess.sql)
DO $$
DECLARE r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gillbert_fullaccess') THEN
    FOR r IN SELECT unnest(ARRAY['outings', 'outing_anglers', 'outing_flags', 'outing_logbook_entries']) AS t LOOP
      EXECUTE format('ALTER TABLE %I OWNER TO gillbert_fullaccess', r.t);
    END LOOP;
    FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = current_schema() AND p.proname IN ('outing_day', 'outing_today', 'outing_date_arg',
               'outing_time_arg', 'outing_fail', 'outing_days', 'outing_tracked', 'outing_crew', 'outing_detail', 'outing_get',
               'outings_list', 'outing_save') LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO gillbert_fullaccess', r.f);
    END LOOP;
  END IF;
END $$;

COMMIT;

-- Check: 4 tables, 12 functions; today's get and the list answer
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = current_schema()
         AND table_name IN ('outings', 'outing_anglers', 'outing_flags', 'outing_logbook_entries')) AS outing_tables,
       (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = current_schema() AND p.proname IN ('outing_day', 'outing_today', 'outing_date_arg',
           'outing_time_arg', 'outing_fail', 'outing_days', 'outing_tracked', 'outing_crew', 'outing_detail', 'outing_get',
           'outings_list', 'outing_save')) AS outing_functions,
       (outing_get('{}')->>'success')::boolean AS get_answers,
       (outings_list('{}')->>'success')::boolean AS list_answers;
