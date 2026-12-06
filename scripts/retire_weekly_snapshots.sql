-- Retire the weekly table snapshots (2026-11-29). The nightly encrypted backup (3:21 AM, every
-- server, 180 days in Azure, restore-tested) replaced them; the n8n workflow
-- "Gillbert - Weekly Postgres Snapshot" is deactivated first, so no new one appears mid-run.
--
-- Drops every snapshot schema: "gillbert_snapshot_YYYYMMDD" and the older ones named only
-- "YYYYMMDD". Leaves public and airtable_backup alone. Run whole, as the admin login, against
-- the gillbert database. Ends with a check row: the schemas left (expect airtable_backup, public).
-- Can't be undone, except from a nightly backup (every snapshot is inside each one).
BEGIN;

DO $$
DECLARE s record;
BEGIN
    FOR s IN
        SELECT nspname FROM pg_namespace
        WHERE nspname ~ '^gillbert_snapshot_\d{8}$' OR nspname ~ '^\d{8}$'
        ORDER BY 1
    LOOP
        RAISE NOTICE 'dropping %', s.nspname;
        EXECUTE format('DROP SCHEMA %I CASCADE', s.nspname);
    END LOOP;
END $$;

COMMIT;

SELECT string_agg(nspname, ', ' ORDER BY nspname) AS schemas_left
FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema';
