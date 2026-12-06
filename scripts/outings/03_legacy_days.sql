-- Legacy days: an outing row, marked is_legacy, for every past lake-day that has catches but no
-- outing yet, so the database says outright which days came before the Logbook. Rows made by the
-- app for a day already past are marked too. Nothing else changes: catches are only read, and a
-- legacy day shows its fish only until an admin turns on scoring for it.
-- Run as the database admin after 01_outings.sql. Safe to re-run (it only adds what's missing).
BEGIN;

INSERT INTO outings (body_of_water_id, outing_date, is_legacy)
SELECT DISTINCT c.body_of_water_id, outing_day(c.caught_when), true
FROM catches c
WHERE c.status = 'Active' AND c.caught_when IS NOT NULL AND c.body_of_water_id IS NOT NULL
  AND outing_day(c.caught_when) < outing_today()
ON CONFLICT (body_of_water_id, outing_date) DO NOTHING;

-- Rows opened after their day had passed (a late flag or line, before this column existed)
UPDATE outings SET is_legacy = true
WHERE NOT is_legacy AND outing_date < outing_day(created_at);

COMMIT;

-- Check: every past lake-day with catches has a row; legacy rows; legacy rows with scoring on
SELECT (SELECT count(*) FROM (SELECT DISTINCT body_of_water_id, outing_day(caught_when) FROM catches
          WHERE status = 'Active' AND caught_when IS NOT NULL AND body_of_water_id IS NOT NULL
            AND outing_day(caught_when) < outing_today()) d
        WHERE NOT EXISTS (SELECT 1 FROM outings o WHERE o.body_of_water_id = d.body_of_water_id
                            AND o.outing_date = d.outing_day)) AS past_days_missing,
       (SELECT count(*) FROM outings WHERE is_legacy) AS legacy_rows,
       (SELECT count(*) FROM outings WHERE is_legacy AND score_kept_at IS NOT NULL) AS legacy_scored;
