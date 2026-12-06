-- Checks for 01_outings.sql: walks one made-up outing through every save, then ROLLS BACK, so
-- nothing it makes is kept. Run as the database admin after 01; the last line says
-- "outings: all checks passed", and any failed check stops with its name.
-- Needs three anglers and one fish species in the database (it only reads those).
-- STAGING ONLY: its made-up catches and lake use up ids even though they roll back, and on
-- production a skipped id would leave a gap in the catch numbers.
BEGIN;

DO $$
DECLARE
  v_lake int;
  a int; b int; c int;
  v_species int;
  r jsonb;
  o jsonb;
  v_flag int;
  v_note int;
  v_today text := outing_today()::text;
  v_crew jsonb;
BEGIN
  SELECT jsonb_agg(id ORDER BY id) INTO r FROM (SELECT id FROM anglers ORDER BY id LIMIT 3) x;
  a := (r->>0)::int; b := (r->>1)::int; c := (r->>2)::int;
  SELECT id INTO STRICT v_species FROM fish_species ORDER BY id LIMIT 1;
  INSERT INTO bodies_of_water (name, status) VALUES ('Outings check lake', 'Active') RETURNING id INTO v_lake;

  -- Nothing yet: an empty outing that can be started
  o := outing_get(jsonb_build_object('lakeId', v_lake))->'outing';
  ASSERT (o->>'exists')::boolean = false, 'empty lake-day: exists false';
  ASSERT (o->'score'->>'flags')::int = 0, 'empty lake-day: no flags';

  -- A catch alone makes it an outing (no row yet), with its angler on the crew
  INSERT INTO catches (record_source, angler_id, fish_species_id, body_of_water_id, caught_when, length_in_inches, notes)
  VALUES ('Outings check', a, v_species, v_lake, now(), 18, 'outings check');
  o := outing_get(jsonb_build_object('lakeId', v_lake))->'outing';
  ASSERT (o->>'exists')::boolean AND o->>'id' IS NULL, 'catch only: exists without a row';
  ASSERT (o->'score'->>'fish')::int = 1 AND (o->'score'->>'flags')::int = 1, 'catch only: 1 on 1';
  ASSERT o->'crew'->0->>'anglerId' = a::text, 'catch only: catcher on the crew';
  ASSERT (o->>'tracked')::boolean = false, 'catch only: not tracked';
  ASSERT outing_get('{}')->'outing'->>'lakeId' = v_lake::text, 'today: the home card finds it';

  -- Guards
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_lake));
  ASSERT r->>'success' = 'false' AND r->>'message' LIKE 'Pick who you are%', 'no byAnglerId refused';
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_lake, 'byAnglerId', b, 'date', '2999-01-01'));
  ASSERT r->>'success' = 'false', 'future day refused';
  r := outing_save(jsonb_build_object('action', 'nope', 'lakeId', v_lake, 'byAnglerId', b));
  ASSERT r->>'success' = 'false', 'unknown action refused';
  r := outing_save('[1]'::jsonb);
  ASSERT r->>'success' = 'false', 'non-object refused';
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', -1, 'byAnglerId', b));
  ASSERT r->>'success' = 'false' AND r->>'message' = 'Pick a lake first.', 'bad lake refused';

  -- B heads out: a row, B on the crew by hand
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_lake, 'byAnglerId', b));
  ASSERT r->>'success' = 'true', 'start: ' || coalesce(r->>'message', '');
  o := r->'outing';
  ASSERT o->>'id' IS NOT NULL AND o->>'startedAt' IS NOT NULL, 'start: row and time';
  ASSERT (o->>'tracked')::boolean, 'start: tracked';
  ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'crew') x WHERE x->>'anglerId' = b::text AND (x->>'added')::boolean),
    'start: B on the crew';
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_lake, 'byAnglerId', b));
  ASSERT r->>'success' = 'true' AND (SELECT count(*) FROM outings WHERE body_of_water_id = v_lake) = 1, 'start twice: one row';

  -- B logs C's missed flag; C joins the crew on it
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', b, 'anglerId', c));
  ASSERT r->>'success' = 'true', 'flag: ' || coalesce(r->>'message', '');
  v_flag := (r->>'id')::int;
  v_flag := (r->>'id')::int;
  o := r->'outing';
  ASSERT (o->'score'->>'fish')::int = 1 AND (o->'score'->>'flags')::int = 2, 'flag: 1 on 2';
  ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'crew') x WHERE x->>'anglerId' = c::text AND (x->>'misses')::int = 1
                 AND NOT (x->>'added')::boolean), 'flag: C on the crew, not by hand';
  -- An unmarked flag counts for the crew only
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', a));
  ASSERT (r->'outing'->>'unassignedMisses')::int = 1 AND (r->'outing'->'score'->>'flags')::int = 3, 'unmarked flag';
  r := outing_save(jsonb_build_object('action', 'unflag', 'lakeId', v_lake, 'byAnglerId', a, 'flagId', (r->>'id')::int));
  ASSERT r->>'success' = 'true', 'A undoes its own flag';

  -- Only whoever logged a flag (or an admin) changes or undoes it
  r := outing_save(jsonb_build_object('action', 'unflag', 'lakeId', v_lake, 'byAnglerId', a, 'flagId', v_flag));
  ASSERT r->>'success' = 'false', 'A cannot undo B''s flag';
  r := outing_save(jsonb_build_object('action', 'flag-edit', 'lakeId', v_lake, 'byAnglerId', b, 'flagId', v_flag,
                                      'anglerId', a));
  ASSERT r->>'success' = 'true' AND r->'outing'->'flags'->0->>'anglerId' = a::text, 'B moves the flag to A';
  UPDATE outing_flags SET gear_id = (SELECT id FROM gear ORDER BY id LIMIT 1) WHERE id = v_flag;
  r := outing_save(jsonb_build_object('action', 'flag-edit', 'lakeId', v_lake, 'byAnglerId', b, 'flagId', v_flag,
                                      'anglerId', c));
  ASSERT (SELECT angler_id = c AND gear_id IS NOT DISTINCT FROM (SELECT id FROM gear ORDER BY id LIMIT 1)
            FROM outing_flags WHERE id = v_flag), 'whose only: the tip-up stays';
  r := outing_save(jsonb_build_object('action', 'flag-edit', 'lakeId', v_lake, 'byAnglerId', b, 'flagId', v_flag,
                                      'anglerId', a));
  r := outing_save(jsonb_build_object('action', 'unflag', 'lakeId', v_lake, 'admin', true, 'flagId', v_flag));
  ASSERT r->>'success' = 'true' AND (r->'outing'->'score'->>'flags')::int = 1, 'admin undoes it';
  r := outing_save(jsonb_build_object('action', 'unflag', 'lakeId', v_lake, 'admin', true, 'flagId', v_flag));
  ASSERT r->>'success' = 'false', 'undo twice: already gone';

  -- Crew by hand: C added by A; B can't take C off, C can; a catcher added by hand stays on
  r := outing_save(jsonb_build_object('action', 'crew-add', 'lakeId', v_lake, 'byAnglerId', a, 'anglerId', c));
  ASSERT r->>'success' = 'true', 'crew-add';
  r := outing_save(jsonb_build_object('action', 'crew-remove', 'lakeId', v_lake, 'byAnglerId', b, 'anglerId', c));
  ASSERT r->>'success' = 'false', 'B cannot remove C (added by A)';
  r := outing_save(jsonb_build_object('action', 'crew-remove', 'lakeId', v_lake, 'byAnglerId', c, 'anglerId', c));
  ASSERT r->>'success' = 'true'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'outing'->'crew') x WHERE x->>'anglerId' = c::text),
     'C takes themself off';
  r := outing_save(jsonb_build_object('action', 'crew-add', 'lakeId', v_lake, 'byAnglerId', b, 'anglerId', a));
  r := outing_save(jsonb_build_object('action', 'crew-remove', 'lakeId', v_lake, 'byAnglerId', b, 'anglerId', a));
  ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'outing'->'crew') x WHERE x->>'anglerId' = a::text
                 AND (x->>'fish')::int = 1), 'a catcher stays on the crew after a by-hand remove';
  -- Added by hand, then a catch: one crew line, both counted
  r := outing_save(jsonb_build_object('action', 'crew-add', 'lakeId', v_lake, 'byAnglerId', c, 'anglerId', c));
  INSERT INTO catches (record_source, angler_id, fish_species_id, body_of_water_id, caught_when, length_in_inches, notes)
  VALUES ('Outings check', c, v_species, v_lake, now(), 24, 'outings check');
  o := outing_get(jsonb_build_object('lakeId', v_lake))->'outing';
  ASSERT (SELECT count(*) FROM jsonb_array_elements(o->'crew') x WHERE x->>'anglerId' = c::text) = 1
     AND (SELECT (x->>'fish')::int FROM jsonb_array_elements(o->'crew') x WHERE x->>'anglerId' = c::text) = 1
     AND (SELECT (x->>'added')::boolean FROM jsonb_array_elements(o->'crew') x WHERE x->>'anglerId' = c::text),
     'added then caught: one line';

  -- Milestones: set by A; B can't clear it, an admin can
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'byAnglerId', a, 'key', 'shackUp'));
  ASSERT r->'outing'->'milestones'->0->>'at' IS NOT NULL AND r->'outing'->'milestones'->0->>'byName' IS NOT NULL, 'shack up';
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'byAnglerId', b, 'key', 'shackUp', 'time', '05:00'));
  ASSERT r->>'success' = 'false', 'B cannot change A''s time';
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'byAnglerId', a, 'key', 'shackUp', 'time', '05:00'));
  ASSERT r->>'success' = 'true' AND r->'outing'->'milestones'->0->>'at' = to_jsonb(outing_time_arg(outing_today(), '05:00'))->>0,
    'A changes own time';
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'byAnglerId', b, 'key', 'shackUp', 'clear', true));
  ASSERT r->>'success' = 'false', 'B cannot clear A''s time';
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'admin', true, 'key', 'shackUp', 'clear', true));
  ASSERT r->>'success' = 'true' AND r->'outing'->'milestones'->0->>'at' IS NULL, 'admin clears it';
  r := outing_save(jsonb_build_object('action', 'milestone', 'lakeId', v_lake, 'byAnglerId', a, 'key', 'shack_up_at = now(); --'));
  ASSERT r->>'success' = 'false', 'milestone key from a fixed list only';

  -- Ice
  r := outing_save(jsonb_build_object('action', 'ice', 'lakeId', v_lake, 'byAnglerId', a, 'iceInches', '14.5'));
  ASSERT (r->'outing'->>'iceInches')::numeric = 14.5, 'ice 14.5';
  r := outing_save(jsonb_build_object('action', 'ice', 'lakeId', v_lake, 'byAnglerId', a, 'iceInches', 'lots'));
  ASSERT r->>'success' = 'false', 'ice must be a number';

  -- Logbook: A writes; B can't edit it; A deletes it
  r := outing_save(jsonb_build_object('action', 'note-add', 'lakeId', v_lake, 'byAnglerId', a, 'text', '  Slow morning.  '));
  v_note := (r->>'id')::int;
  ASSERT r->'outing'->'logbook'->0->>'text' = 'Slow morning.', 'note-add trims';
  r := outing_save(jsonb_build_object('action', 'note-edit', 'lakeId', v_lake, 'byAnglerId', b, 'noteId', v_note, 'text', 'x'));
  ASSERT r->>'success' = 'false', 'B cannot edit A''s line';
  r := outing_save(jsonb_build_object('action', 'note-add', 'lakeId', v_lake, 'admin', true, 'text', 'x'));
  ASSERT r->>'success' = 'false', 'a line needs a name';
  r := outing_save(jsonb_build_object('action', 'note-add', 'lakeId', v_lake, 'byAnglerId', a, 'text', repeat('x', 1001)));
  ASSERT r->>'success' = 'false', 'too long';

  -- A past day: fish only until an admin turns scoring on; then admin flags, time optional
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', a,
                                      'date', (outing_today() - 3)::text, 'time', '13:20'));
  ASSERT r->>'success' = 'false' AND r->>'message' LIKE 'Only an admin%', 'past flag: not for non-admins';
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'admin', true,
                                      'date', (outing_today() - 3)::text, 'time', '13:20'));
  ASSERT r->>'success' = 'false' AND r->>'message' LIKE 'Turn on scoring%', 'past flag: scoring off';
  ASSERT NOT EXISTS (SELECT 1 FROM outings WHERE body_of_water_id = v_lake AND outing_date = outing_today() - 3),
    'a refused save leaves no row';
  r := outing_save(jsonb_build_object('action', 'keep-score', 'lakeId', v_lake, 'byAnglerId', a,
                                      'date', (outing_today() - 3)::text));
  ASSERT r->>'success' = 'false', 'keep-score: admin only';
  r := outing_save(jsonb_build_object('action', 'keep-score', 'lakeId', v_lake, 'byAnglerId', a, 'admin', true));
  ASSERT r->>'success' = 'false', 'keep-score: not today';
  r := outing_save(jsonb_build_object('action', 'keep-score', 'lakeId', v_lake, 'byAnglerId', a, 'admin', true,
                                      'date', (outing_today() - 3)::text));
  ASSERT r->>'success' = 'true' AND (r->'outing'->>'isLegacy')::boolean AND (r->'outing'->>'tracked')::boolean
     AND r->'outing'->>'scoreKeptAt' IS NOT NULL, 'keep-score: legacy, scored';
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', a, 'admin', true,
                                      'date', (outing_today() - 3)::text, 'time', '13:20'));
  ASSERT r->>'success' = 'true' AND outing_day((r->'outing'->'flags'->0->>'at')::timestamptz) = outing_today() - 3,
    'past flag on its day';
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', a, 'admin', true,
                                      'date', (outing_today() - 3)::text, 'count', 3));
  ASSERT r->>'success' = 'true' AND jsonb_array_length(r->'outing'->'flags') = 4
     AND r->'outing'->'flags'->3->>'at' IS NULL AND (r->'outing'->'score'->>'flags')::int = 4, 'three flags, no time';
  r := outing_save(jsonb_build_object('action', 'flag', 'lakeId', v_lake, 'byAnglerId', a, 'admin', true,
                                      'date', (outing_today() - 3)::text, 'count', 2, 'time', '10:00'));
  ASSERT r->>'success' = 'false', 'several flags cannot share a time';
  SELECT max(f.id) INTO v_flag FROM outing_flags f JOIN outings o ON o.id = f.outing_id
   WHERE o.body_of_water_id = v_lake AND o.outing_date = outing_today() - 3 AND f.flagged_at IS NULL;
  r := outing_save(jsonb_build_object('action', 'flag-edit', 'lakeId', v_lake, 'byAnglerId', a,
                                      'date', (outing_today() - 3)::text, 'flagId', v_flag, 'time', '15:05'));
  ASSERT r->>'success' = 'true' AND (SELECT flagged_at IS NOT NULL FROM outing_flags WHERE id = v_flag)
     AND (SELECT count(*) FROM outing_flags WHERE id = v_flag AND angler_id IS NULL) = 1, 'flag-edit: time only';
  r := outing_save(jsonb_build_object('action', 'keep-score', 'lakeId', v_lake, 'admin', true, 'clear', true,
                                      'date', (outing_today() - 3)::text));
  ASSERT r->>'success' = 'false', 'keep-score off: not with flags';
  ASSERT outing_time_arg(outing_today(), '24:00') IS NULL AND outing_time_arg(outing_today(), '23:59') IS NOT NULL,
    'times run 00:00 to 23:59';

  -- The list: two outings this week, both catches, the logbook line, A and C scored
  r := outings_list(jsonb_build_object('from', (outing_today() - 7)::text, 'to', v_today));
  ASSERT (SELECT count(*) FROM jsonb_array_elements(r->'outings') x WHERE x->>'lakeId' = v_lake::text) = 2, 'list: 2 outings';
  ASSERT (SELECT x->'biggest'->>'length' FROM jsonb_array_elements(r->'outings') x
           WHERE x->>'lakeId' = v_lake::text AND x->>'date' = v_today) = '24', 'list: biggest';
  ASSERT (SELECT x->'firstLine'->>'text' FROM jsonb_array_elements(r->'outings') x
           WHERE x->>'lakeId' = v_lake::text AND x->>'date' = v_today) = 'Slow morning.', 'list: first line';
  ASSERT (outings_list('{"from": "junk"}')->>'success')::boolean, 'list: junk dates ignored';

  -- An old day with only a catch and a logbook line: fish only, not tracked, not in the score
  INSERT INTO catches (record_source, angler_id, fish_species_id, body_of_water_id, caught_when, length_in_inches, notes)
  VALUES ('Outings check', c, v_species, v_lake, (outing_today() - 5)::timestamp + time '10:00', 15, 'outings check');
  r := outing_save(jsonb_build_object('action', 'note-add', 'lakeId', v_lake, 'byAnglerId', c,
                                      'date', (outing_today() - 5)::text, 'text', 'Old day.'));
  ASSERT r->>'success' = 'true' AND (r->'outing'->>'tracked')::boolean = false
     AND (r->'outing'->>'isLegacy')::boolean, 'a line on an old day: legacy, not tracked';
  r := outing_save(jsonb_build_object('action', 'crew-add', 'lakeId', v_lake, 'byAnglerId', c, 'anglerId', b,
                                      'date', (outing_today() - 5)::text));
  ASSERT r->>'success' = 'true' AND (r->'outing'->>'tracked')::boolean = false, 'anyone adds crew on an old day';
  r := outings_list(jsonb_build_object('from', (outing_today() - 7)::text, 'to', v_today));
  ASSERT (SELECT (x->>'tracked')::boolean FROM jsonb_array_elements(r->'outings') x
           WHERE x->>'lakeId' = v_lake::text AND x->>'date' = (outing_today() - 5)::text) = false, 'list: old day untracked';
  ASSERT (SELECT (x->>'tracked')::boolean FROM jsonb_array_elements(r->'outings') x
           WHERE x->>'lakeId' = v_lake::text AND x->>'date' = (outing_today() - 3)::text), 'list: a past flag tracks';
  ASSERT (r->'totals'->>'fish')::int - (r->'totals'->>'trackedFish')::int
       = (SELECT coalesce(sum((x->>'fish')::int), 0) FROM jsonb_array_elements(r->'outings') x WHERE NOT (x->>'tracked')::boolean),
    'list: untracked fish kept out of the score';
  ASSERT (SELECT (x->>'trackedFish')::int < (x->>'fish')::int FROM jsonb_array_elements(r->'anglers') x
           WHERE x->>'anglerId' = c::text), 'list: C''s old-day fish not in C''s score';

  r := outing_save(jsonb_build_object('action', 'note-delete', 'lakeId', v_lake, 'byAnglerId', a, 'noteId', v_note));
  ASSERT r->>'success' = 'true' AND jsonb_array_length(r->'outing'->'logbook') = 0, 'A deletes own line';

  -- Delete: whoever started it, only while nothing else is on it; an admin any time; catches stay
  INSERT INTO bodies_of_water (name, status) VALUES ('Outings check lake 2', 'Active') RETURNING id INTO v_note;
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_note, 'byAnglerId', b));
  r := outing_save(jsonb_build_object('action', 'delete', 'lakeId', v_note, 'byAnglerId', a));
  ASSERT r->>'success' = 'false', 'delete: not someone else''s';
  r := outing_save(jsonb_build_object('action', 'delete', 'lakeId', v_note, 'byAnglerId', b));
  ASSERT r->>'success' = 'true' AND NOT EXISTS (SELECT 1 FROM outings WHERE body_of_water_id = v_note)
     AND (r->'outing'->>'exists')::boolean = false, 'delete: the starter, nothing else on it';
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_note, 'byAnglerId', b));
  r := outing_save(jsonb_build_object('action', 'note-add', 'lakeId', v_note, 'byAnglerId', b, 'text', 'Wrong lake.'));
  r := outing_save(jsonb_build_object('action', 'delete', 'lakeId', v_note, 'byAnglerId', b));
  ASSERT r->>'success' = 'false' AND r->>'message' LIKE 'Things have been logged%', 'delete: not once something''s on it';
  r := outing_save(jsonb_build_object('action', 'delete', 'lakeId', v_lake, 'admin', true));
  ASSERT r->>'success' = 'true' AND NOT EXISTS (SELECT 1 FROM outings WHERE body_of_water_id = v_lake AND outing_date = outing_today())
     AND (r->'outing'->>'exists')::boolean AND (r->'outing'->'score'->>'fish')::int > 0, 'delete: admin; catches stay';
  r := outing_save(jsonb_build_object('action', 'delete', 'lakeId', v_lake, 'admin', true));
  ASSERT r->>'success' = 'false', 'delete twice: already gone';

  -- A flag or line named on another outing's save is "not there" (never touched)
  r := outing_save(jsonb_build_object('action', 'start', 'lakeId', v_note, 'byAnglerId', a));
  SELECT max(f.id) INTO v_flag FROM outing_flags f JOIN outings o ON o.id = f.outing_id WHERE o.body_of_water_id = v_lake;
  r := outing_save(jsonb_build_object('action', 'unflag', 'lakeId', v_note, 'admin', true, 'flagId', v_flag));
  ASSERT r->>'success' = 'false' AND EXISTS (SELECT 1 FROM outing_flags WHERE id = v_flag), 'unflag: only this outing''s flags';

    RAISE NOTICE 'outings: all checks passed';
END $$;

SELECT 'outings: all checks passed' AS result;

ROLLBACK;
