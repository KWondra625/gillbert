-- Retire gillbert_app, the old n8n login (production only; Staging never had it). Since The Big
-- Freeze (2026-11-22) every Gillbert workflow connects as gillbert_fullaccess; gillbert_app was
-- kept as a member of gillbert_fullaccess only as the instant undo for that switch.
--
-- Run whole, as the admin login, in the gillbert database. One transaction: it stops, changing
-- nothing, if gillbert_app owns anything here or has an open session. Changes no data.
-- Ends with a check row: app_login_exists false, sessions 0.
-- Undo (not expected to be needed): CREATE ROLE gillbert_app LOGIN; GRANT gillbert_fullaccess TO
-- gillbert_app; set a password by hand; point the n8n credential back at it.
BEGIN;

DO $$
BEGIN
  IF (SELECT NOT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Run this as the database admin (a superuser), not %', current_user;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gillbert_app') THEN
    RAISE NOTICE 'gillbert_app is already gone; nothing to do';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename = 'gillbert_app') THEN
    RAISE EXCEPTION 'gillbert_app has an open session: something still uses it. Stopping.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE pg_get_userbyid(relowner) = 'gillbert_app')
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE pg_get_userbyid(nspowner) = 'gillbert_app')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pg_get_userbyid(proowner) = 'gillbert_app')
     OR EXISTS (SELECT 1 FROM pg_database WHERE pg_get_userbyid(datdba) = 'gillbert_app') THEN
    RAISE EXCEPTION 'gillbert_app still owns something; run gillbert_fullaccess.sql first. Stopping.';
  END IF;

  REVOKE gillbert_fullaccess FROM gillbert_app;
  -- Owns nothing (checked above), so this only removes its leftover grants (e.g. vw_catch_details)
  DROP OWNED BY gillbert_app;
  DROP ROLE gillbert_app;
END $$;

COMMIT;

SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gillbert_app') AS app_login_exists,
       (SELECT count(*) FROM pg_stat_activity WHERE usename = 'gillbert_app') AS sessions,
       has_table_privilege('gillbert_fullaccess', 'catches', 'SELECT,INSERT,UPDATE,DELETE') AS fullaccess_writes_catches;
