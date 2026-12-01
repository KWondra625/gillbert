-- Chat History (#17): the admin page that reads Catch Chat and Ask Gillbert conversations.
--
-- Run whole, as the database admin, in the Gillbert database. Safe to re-run. Ends with a check
-- row: t | t | t | t | t.
--
-- What it adds (nothing existing is changed or removed):
--   chat_messages.created_at   when each message was saved, from now on. The table belongs to
--                              n8n's chat memory node, which names its columns, so a new column
--                              doesn't affect it. Added WITHOUT a value for older rows (a default
--                              on ADD COLUMN would stamp them all with today), then given its
--                              default: older messages stay "time unknown".
--   chat_messages index        on (session_id, id), so one chat reads quickly.
--   ask_gillbert_chats         one row per Ask Gillbert chat: who, started, last message.
--                              Catch Chat needs none: it already records who and when.
--   ask_gillbert_chat_seen(key, angler)   called by Ask Gillbert on every turn (bound params).
--   chat_history_list()        every chat, newest first, for the list.
--   chat_history_get(key)      one chat's messages, as said (no workflow wrapping).
--
-- How a chat is told apart: chat_messages.session_id is "catch_conversation_<id>" or
-- "ask_gillbert_conversation_<id>". A Catch Chat that logged catches has a conversations row
-- (n8n_conversation_id = <id>), and each catch it logged points at that row.
BEGIN;

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
ALTER TABLE chat_messages ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS chat_messages_session_id_id ON chat_messages (session_id, id);

CREATE TABLE IF NOT EXISTS ask_gillbert_chats (
    chat_key VARCHAR(255) PRIMARY KEY,            -- the chat_messages.session_id of this chat
    angler_id INT REFERENCES anglers(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Ask Gillbert, every turn: SELECT ask_gillbert_chat_seen($1, $2) with the browser's chat id and
-- the logged-in angler's id. Never raises: a bad value just records less.
CREATE OR REPLACE FUNCTION ask_gillbert_chat_seen(p_session text, p_angler text) RETURNS boolean
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_key text;
  v_angler int;
BEGIN
  IF coalesce(p_session, '') !~ '^[A-Za-z0-9-]{1,100}$' THEN
    RETURN false;
  END IF;
  v_key := 'ask_gillbert_conversation_' || p_session;
  IF p_angler ~ '^\d{1,9}$' THEN
    SELECT id INTO v_angler FROM anglers WHERE id = p_angler::int;
  END IF;
  INSERT INTO ask_gillbert_chats AS c (chat_key, angler_id) VALUES (v_key, v_angler)
  ON CONFLICT (chat_key) DO UPDATE
    SET last_message_at = CURRENT_TIMESTAMP,
        angler_id = coalesce(c.angler_id, EXCLUDED.angler_id);
  RETURN true;
END $$;

-- Text to jsonb, or NULL when it isn't JSON.
CREATE OR REPLACE FUNCTION chat_try_jsonb(t text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN t::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- Catch Chat stores the angler's message wrapped as "STATE:\n{…}\n\nUSER_MESSAGE:\n<typed>\n\n
-- Respond only with…". This returns what was typed (or the content as is, if it isn't wrapped).
CREATE OR REPLACE FUNCTION chat_typed_text(c text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN c LIKE 'STATE:%' AND position(E'USER_MESSAGE:\n' in c) > 0
              THEN btrim(regexp_replace(substr(c, position(E'USER_MESSAGE:\n' in c) + 14),
                                        E'\\n+Respond only with a valid JSON object\\..*$', ''), E' \n\r\t')
              ELSE c END
$$;

-- The STATE block of a wrapped Catch Chat message (who, started_at, updatedAt…), or NULL. It
-- ends at its first blank line (indented JSON never has one); other blocks (GEAR) may follow.
CREATE OR REPLACE FUNCTION chat_catch_state(c text) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN c LIKE E'STATE:\n%' THEN chat_try_jsonb(split_part(substr(c, 8), E'\n\n', 1)) END
$$;

-- Timestamp from text, or NULL.
CREATE OR REPLACE FUNCTION chat_try_ts(t text) RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN t::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- The messages chat_history_rows works from: one chat's by its key (straight through the index),
-- or, with no key, every chat's. Two plain queries on purpose: one query with "no key, or this
-- key" can't use the index, so a single chat would read the whole table.
CREATE OR REPLACE FUNCTION chat_history_messages(p_key text) RETURNS TABLE (
  id int, k text, created_at timestamptz, typ text, c text)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF p_key IS NOT NULL THEN
    RETURN QUERY SELECT m.id, m.session_id::text, m.created_at, m.message->>'type', m.message->>'content'
      FROM chat_messages m WHERE m.session_id = p_key;
  ELSE
    RETURN QUERY SELECT m.id, m.session_id::text, m.created_at, m.message->>'type', m.message->>'content'
      FROM chat_messages m
      WHERE left(m.session_id, 19) = 'catch_conversation_' OR left(m.session_id, 26) = 'ask_gillbert_conversation_';
  END IF;
END $$;

-- One row per chat with everything the list and a transcript header need. "status":
--   Catch Chat:   logged (≥1 catch) · ended (finished, nothing logged) · open (active in the last
--                 30 minutes) · left_open (quiet longer, never finished)
--   Ask Gillbert: active (a message in the last 10 minutes) · idle
CREATE OR REPLACE FUNCTION chat_history_rows(p_key text) RETURNS TABLE (
  chat_key text, last_id int, chat jsonb)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH m AS (
    SELECT * FROM chat_history_messages(p_key)
    -- a key with nothing after the prefix isn't one chat (a workflow bug once wrote many chats under it)
    WHERE (left(k, 19) = 'catch_conversation_' AND length(k) > 19)
       OR (left(k, 26) = 'ask_gillbert_conversation_' AND length(k) > 26)
  ), agg AS (
    SELECT k,
           CASE WHEN left(k, 19) = 'catch_conversation_' THEN 'catch' ELSE 'ask' END AS kind,
           count(*) AS n, count(*) FILTER (WHERE typ = 'human') AS turns,
           min(created_at) AS first_at, max(created_at) AS last_at, max(id) AS last_id,
           (array_agg(c ORDER BY id) FILTER (WHERE typ = 'human'))[1] AS first_human,
           (array_agg(c ORDER BY id DESC) FILTER (WHERE typ = 'human'))[1] AS last_human,
           (array_agg(c ORDER BY id DESC) FILTER (WHERE typ = 'ai'))[1] AS last_ai,
           -- who: any turn's STATE may carry it (older chats only on some turns)
           max(substring(c from E'"logged_in_angler_id": (\\d{1,9})[,\\n}]')::int) FILTER (WHERE typ = 'human') AS state_angler
    FROM m GROUP BY k
  ), x AS (
    SELECT a.*,
           CASE WHEN kind = 'catch' THEN substr(k, 20) END AS conv_id,
           chat_catch_state(first_human) AS s1,
           chat_catch_state(last_human) AS s2,
           g.angler_id AS ask_angler, g.started_at AS ask_started, g.last_message_at AS ask_last
    FROM agg a LEFT JOIN ask_gillbert_chats g ON g.chat_key = a.k
  ), y AS (
    SELECT x.*, cv.id AS cv_id, cv.ended_at AS cv_ended, cv.started_at AS cv_started,
           coalesce(cv.logged_in_angler_id, state_angler, ask_angler) AS angler_id,
           CASE WHEN kind = 'catch'
                THEN coalesce(first_at, cv.started_at, chat_try_ts(s1->>'started_at'))
                ELSE coalesce(first_at, ask_started) END AS started,
           CASE WHEN kind = 'catch'
                THEN coalesce(last_at, cv.ended_at, chat_try_ts(s2->>'updatedAt'))
                ELSE coalesce(last_at, ask_last) END AS last_seen
    FROM x
    -- several conversations rows can share an id only by accident; take the newest
    LEFT JOIN LATERAL (SELECT * FROM conversations c WHERE x.conv_id IS NOT NULL AND c.n8n_conversation_id = x.conv_id
                       ORDER BY c.id DESC LIMIT 1) cv ON true
  )
  SELECT y.k, y.last_id::int, jsonb_build_object(
    'key', y.k,
    'type', y.kind,
    'anglerId', y.angler_id,
    'anglerName', an.display_name,
    'startedAt', y.started,
    'lastAt', y.last_seen,
    'messages', y.n,
    'turns', y.turns,
    'first', left(chat_typed_text(y.first_human), 200),
    'step', CASE WHEN y.kind = 'catch' THEN chat_try_jsonb(y.last_ai)->'output'->>'conversation_status' END,
    'catches', coalesce(ct.list, '[]'::jsonb),
    'status', CASE
      WHEN y.kind = 'ask' THEN CASE WHEN y.last_seen > now() - interval '10 minutes' THEN 'active' ELSE 'idle' END
      WHEN ct.list IS NOT NULL THEN 'logged'
      WHEN y.cv_ended IS NOT NULL THEN 'ended'
      WHEN y.last_seen > now() - interval '30 minutes' THEN 'open'
      ELSE 'left_open' END)
  FROM y
  LEFT JOIN anglers an ON an.id = y.angler_id
  LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id', c.id, 'catchNumber', c.catch_number) ORDER BY c.id) AS list
                     FROM catches c WHERE y.cv_id IS NOT NULL AND c.conversation_id = y.cv_id) ct ON true
$$;

-- GET gillbert/chats/list → {success, chats: [...]}, newest first (message ids only grow, so the
-- last message id orders chats correctly even where the time isn't known).
CREATE OR REPLACE FUNCTION chat_history_list() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('success', true,
    'chats', coalesce((SELECT jsonb_agg(chat ORDER BY last_id DESC) FROM chat_history_rows(NULL)), '[]'::jsonb))
$$;

-- GET gillbert/chats/get?key=… → {success, chat: {...as in the list}, messages: [...]}
-- Each message: role (angler | gillbert), text (what was said), at (or null), and for Catch Chat's
-- replies, picked (the details Gillbert pulled out so far) and step (its conversation status).
CREATE OR REPLACE FUNCTION chat_history_get(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_chat jsonb;
BEGIN
  IF coalesce(p_key, '') !~ '^(catch_conversation_|ask_gillbert_conversation_)[A-Za-z0-9-]{1,100}$' THEN
    RETURN jsonb_build_object('success', false, 'message', 'That chat link isn''t right.');
  END IF;
  SELECT chat INTO v_chat FROM chat_history_rows(p_key);
  IF v_chat IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'That chat wasn''t found. It may have been removed.');
  END IF;
  RETURN jsonb_build_object('success', true, 'chat', v_chat, 'messages', coalesce((
    SELECT jsonb_agg(
      CASE WHEN m.message->>'type' = 'human'
        THEN jsonb_build_object('role', 'angler', 'at', m.created_at,
                                'text', chat_typed_text(m.message->>'content'))
        ELSE (SELECT jsonb_build_object('role', 'gillbert', 'at', m.created_at,
                       'text', coalesce(j->'output'->>'reply', m.message->>'content'),
                       'picked', j->'output'->'extracted',
                       'step', j->'output'->>'conversation_status')
              FROM (SELECT CASE WHEN v_chat->>'type' = 'catch'
                                THEN chat_try_jsonb(m.message->>'content') END AS j) p)
      END ORDER BY m.id)
    FROM chat_messages m
    WHERE m.session_id = p_key AND m.message->>'type' IN ('human', 'ai')), '[]'::jsonb));
END $$;

-- Same owner as the rest of the database (scripts/roles/gillbert_fullaccess.sql)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gillbert_fullaccess') THEN
    ALTER TABLE ask_gillbert_chats OWNER TO gillbert_fullaccess;
    ALTER FUNCTION ask_gillbert_chat_seen(text, text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_try_jsonb(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_typed_text(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_catch_state(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_try_ts(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_history_messages(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_history_rows(text) OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_history_list() OWNER TO gillbert_fullaccess;
    ALTER FUNCTION chat_history_get(text) OWNER TO gillbert_fullaccess;
  END IF;
END $$;

COMMIT;

-- Check: column, index, table, functions there; list answers
SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'chat_messages' AND column_name = 'created_at') AS created_at_column,
       to_regclass('public.chat_messages_session_id_id') IS NOT NULL AS session_index,
       to_regclass('public.ask_gillbert_chats') IS NOT NULL AS ask_chats_table,
       to_regprocedure('public.ask_gillbert_chat_seen(text,text)') IS NOT NULL AS seen_function,
       (chat_history_list()->>'success')::boolean AS list_answers;
