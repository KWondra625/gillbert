"""Catch Chat: a suggested lake from today's outing, your own last catch, or the crew's last catch,
and the lake the angler names always wins.

Why (2026-12-06): Catch Chat's recent-catch note was "the most recently logged catch by anyone in
the last 12 hours". In a Staging test run that catch was on an inactive test lake, and the AI used
that lake even though the angler had said "Pine Lake". Kurt wants the recent context to keep
helping (5-10 catches over a few hours shouldn't need the lake every time), but a lake the angler
names must win, and only active lakes may be suggested.

One workflow changes, Gillbert - Catch Chat:
  - "Get Most Recent Catch" becomes one query (same node, same place; carries on if it fails): the
    suggested lake, in this order: an outing the chatting angler headed out on today (on its crew by
    hand), their own last catch in the last 12 hours,
    the crew's last catch in the last 12 hours. Active lakes only. It also returns the crew's last
    catch (active lakes only) for the "another one already!" flavor, as before.
  - "Build Recent Context Note" writes "Suggested lake if the angler doesn't name one: <lake> (<why>)."
    in front of the old "Last logged catch: ..." sentence, which no longer names a lake (in a Staging
    test the AI followed that lake over the suggestion). No new data table column: the note already
    travels with the conversation as recent_context_note.
  - "Insert New Local Conversation Record": a new chat's lake starts as the suggested lake. Before, it
    was the crew's last catch's lake, inactive ones included: the actual cause of the test failure.
  - AI Agent's system message: the recent_context_note paragraph says when the suggested lake may
    be used (only when the user names none, and said back in the recap) and that a named lake wins.

Needs first: scripts/outings/01_outings.sql (the query reads today's outing crew). On production:
after Gear Up G4.13.

  python -I -X utf8 catch_chat/deploy_recent_lake.py                    Staging dry run: backup + diff, writes nothing
  python -I -X utf8 catch_chat/deploy_recent_lake.py --apply            Staging write (Kurt's OK)
  python -I -X utf8 catch_chat/deploy_recent_lake.py --prod [--apply]   production: ONLY at release, with Kurt's separate OK
  python -I -X utf8 catch_chat/deploy_recent_lake.py [--prod] --restore <backup dir>   put the backup back
  python -I -X utf8 catch_chat/deploy_recent_lake.py --print-prompt     the full new system message (for n8n-logic/)

A re-run is safe: changes already in place are skipped. Backups go to catch_chat/drafts/ (not committed).
"""
import copy, difflib, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import api  # noqa: E402

APPLY = "--apply" in sys.argv
HOST = "bridge01" if "--prod" in sys.argv else "pi"
RESTORE = sys.argv[sys.argv.index("--restore") + 1] if "--restore" in sys.argv else None
STAMP = time.strftime("%Y%m%d-%H%M%S")
CHAT_WF = "Gillbert - Catch Chat"

# $1: the chatting angler's id (may be blank). The outing day is Central time (outing_today()).
RECENT_SQL = """WITH me AS (SELECT NULLIF($1::text, '')::int AS id),
on_outing AS (   -- 1. an outing the chatting angler headed out on today (on its crew by hand: "We're
                 --    heading out" or "Add someone"); a lake they only caught on is tier 2's job. If they
                 --    headed out on two lakes today (heading out on a second doesn't take them off the
                 --    first), the most recent wins: when they joined, or their latest catch there
  SELECT w.name, 'outing' AS src
  FROM me
  JOIN outing_anglers oa ON oa.angler_id = me.id
  JOIN outings o ON o.id = oa.outing_id AND o.outing_date = outing_today()
  JOIN bodies_of_water w ON w.id = o.body_of_water_id AND w.status = 'Active'
  ORDER BY greatest(oa.added_at, (SELECT max(d.caught_when) FROM vw_catch_details d
                                  WHERE d.angler_id = me.id AND d.body_of_water_id = o.body_of_water_id
                                    AND d.caught_when >= now() - interval '12 hours')) DESC, w.name
  LIMIT 1),
mine AS (        -- 2. their own last catch in the last 12 hours
  SELECT d.body_of_water_name AS name, 'mine' AS src
  FROM me
  JOIN vw_catch_details d ON d.angler_id = me.id
  JOIN bodies_of_water w ON w.id = d.body_of_water_id AND w.status = 'Active'
  WHERE d.caught_when >= now() - interval '12 hours'
  ORDER BY d.caught_when DESC
  LIMIT 1),
crew AS (        -- 3. the crew's last catch in the last 12 hours (also the "another one already!" flavor)
  SELECT d.body_of_water_name AS name, 'crew' AS src, d.caught_when, d.length_in_inches,
         d.fish_species_name, d.body_of_water_name
  FROM vw_catch_details d
  JOIN bodies_of_water w ON w.id = d.body_of_water_id AND w.status = 'Active'
  WHERE d.caught_when >= now() - interval '12 hours'
  ORDER BY d.caught_when DESC
  LIMIT 1),
pick AS (
  SELECT name, src FROM (
    SELECT name, src, 1 AS o FROM on_outing
    UNION ALL SELECT name, src, 2 FROM mine
    UNION ALL SELECT name, src, 3 FROM crew) x
  ORDER BY o
  LIMIT 1)
SELECT (SELECT name FROM pick) AS suggested_lake, (SELECT src FROM pick) AS suggested_from,
       crew.caught_when, crew.length_in_inches, crew.fish_species_name, crew.body_of_water_name
FROM (SELECT 1) one
LEFT JOIN crew ON true;"""

# As an array, so a blank id is still one (empty) parameter, like the repo's other scripts
ANGLER_PARAM = "={{ [ String($('Set Context').item.json.logged_in_angler_id ?? '') ] }}"

# The lake a new chat starts with (STATE's body_of_water_raw). It was the crew's last catch's lake,
# inactive lakes included: that's what put the Staging test's catch on its inactive test lake.
PREFILL_OLD = "={{ $('Get Most Recent Catch').first()?.json?.body_of_water_name ?? null }}"
PREFILL_NEW = "={{ $('Get Most Recent Catch').first()?.json?.suggested_lake ?? null }}"

NOTE_JS = r"""const recent = $('Get Most Recent Catch').first()?.json ?? {};
const count = Number($('Count Recent Catches').first()?.json?.count ?? 0);
const parts = [];

// A lake to use when the angler doesn't name one: today's outing, their own last catch, or the
// crew's last catch (active lakes only; see "Get Most Recent Catch")
if (recent.suggested_lake) {
  const why = {
    outing: "they're on today's outing there",
    mine: 'their own last catch today was there',
    crew: "the crew's last catch was there",
  }[recent.suggested_from] || '';
  parts.push(`Suggested lake if the angler doesn't name one: ${recent.suggested_lake}${why ? ` (${why})` : ''}.`);
}

// The crew's last catch, for "another one already!" (no lake: the suggested lake above is the only
// lake in the note, so the AI never mistakes this one for it)
if (recent.caught_when) {
  const diffMins = Math.round((Date.now() - new Date(recent.caught_when).getTime()) / 60000);
  const elapsed = diffMins < 60
    ? `${diffMins} minute${diffMins === 1 ? '' : 's'} ago`
    : `${Math.round(diffMins / 60)} hour${Math.round(diffMins / 60) === 1 ? '' : 's'} ago`;
  const lengthPart = recent.length_in_inches ? `${recent.length_in_inches}" ` : '';
  parts.push(`Last logged catch (by anyone in the group): ${elapsed} — ${lengthPart}${recent.fish_species_name}. Catch #${count} in the last 12 hours.`);
}

return [{ json: { recent_context_note: parts.length ? parts.join(' ') : null } }];"""

PROMPT_OLD = ("- STATE may include `recent_context_note` — a short note about the most recently logged catch (by anyone in the group) "
              "and how long ago it was. This is flavor/context only, never a source of truth for the current catch's own fields — "
              "those must always come from the user's message. Use it to react naturally to back-to-back catches (e.g. \"Nice, "
              "another one already!\") and to gauge tone by recency (a catch minutes ago deserves more enthusiasm than one hours ago).\n")
PROMPT_NEW = ("- STATE may include `recent_context_note` — a short note that may start with \"Suggested lake if the angler doesn't "
              "name one: <lake>\" and may describe the most recently logged catch (by anyone in the group) and how long ago it was.\n"
              "  - The lake: if the user names a lake (or river) for this catch, always use what they said, even when it differs "
              "from the suggestion. If they don't name one, you may fill body_of_water_raw with the suggested lake instead of asking, "
              "and say the lake in your recap so they can correct it (\"...on Pine Lake, right?\"). Never take the lake from an earlier "
              "catch or chat you remember: only from the user's words or the \"Suggested lake\".\n"
              "  - Everything else (species, length, time, who caught it, depth, tip-up, bait, notes) must always come from the "
              "user's message, never from this note.\n"
              "  - Use the last-catch part to react naturally to back-to-back catches (e.g. \"Nice, another one already!\") and to "
              "gauge tone by recency (a catch minutes ago deserves more enthusiasm than one hours ago).\n")


def node(nodes, name):
    n = next((x for x in nodes if x["name"] == name), None)
    if n is None:
        sys.exit(f"STOP: no node {name!r}")
    return n


def show_diff(title, a, b):
    print(f"\n=== {title}")
    print("".join(l for l in difflib.unified_diff(json.dumps(a, indent=1, ensure_ascii=False, sort_keys=True).splitlines(True),
                                                   json.dumps(b, indent=1, ensure_ascii=False, sort_keys=True).splitlines(True), n=1)
                  if not l.startswith(("---", "+++"))))


def get(path):
    s, d = api.call(HOST, "GET", path)
    if s != 200:
        sys.exit(f"STOP: GET {path} -> {s}")
    return d


def write(method, path, body=None):
    s, d = api.call(HOST, method, path, body)
    if s >= 300:
        sys.exit(f"STOP: {method} {path} -> {s} {str(d)[:300]}")
    return d


def put_workflow(wf_id, live, nodes, connections):
    payload = {"name": live["name"], "nodes": nodes, "connections": connections,
               "settings": {k: v for k, v in (live.get("settings") or {}).items() if k in ("executionOrder", "callerPolicy")}}
    if HOST == "pi":
        api.grant_pi_writes({("POST", f"/workflows/{wf_id}/deactivate"): 1, ("PUT", f"/workflows/{wf_id}"): 1,
                             ("POST", f"/workflows/{wf_id}/activate"): 1}, time.time() + 600)
    if live["active"]:
        write("POST", f"/workflows/{wf_id}/deactivate")
    write("PUT", f"/workflows/{wf_id}", payload)
    if live["active"]:
        write("POST", f"/workflows/{wf_id}/activate")
    return get(f"/workflows/{wf_id}")


def plan(live):
    nodes = copy.deepcopy(live["nodes"])
    recent = node(nodes, "Get Most Recent Catch")
    recent["parameters"] = {"operation": "executeQuery", "query": RECENT_SQL,
                            "options": {"queryReplacement": ANGLER_PARAM}}
    recent["alwaysOutputData"] = True
    recent["onError"] = "continueRegularOutput"   # a failed lookup never stops the chat: no suggestion, that's all
    node(nodes, "Build Recent Context Note")["parameters"]["jsCode"] = NOTE_JS
    # A new chat starts with the lake pre-filled: the suggested lake now, not the crew's last catch
    cols = node(nodes, "Insert New Local Conversation Record")["parameters"]["columns"]["value"]
    if cols.get("body_of_water_raw") not in (PREFILL_OLD, PREFILL_NEW):
        sys.exit(f"STOP: Insert New Local Conversation Record body_of_water_raw is {cols.get('body_of_water_raw')!r}")
    cols["body_of_water_raw"] = PREFILL_NEW
    agent = node(nodes, "AI Agent")
    sm = agent["parameters"]["options"]["systemMessage"]
    if PROMPT_NEW not in sm:
        # The paragraph runs from its first line to the end of STATE PRESERVATION; this also
        # replaces an earlier draft of the new text (Staging, 2026-12-06)
        start = sm.find("- STATE may include `recent_context_note`")
        end = sm.find("\n---", start)
        if start < 0 or end < 0 or sm.count("- STATE may include `recent_context_note`") != 1:
            sys.exit("STOP: AI Agent system message: can't find the one recent_context_note paragraph")
        if PROMPT_OLD not in sm and "Suggested lake if the angler" not in sm[start:end]:
            sys.exit("STOP: AI Agent system message: the recent_context_note paragraph isn't one this script knows")
        agent["parameters"]["options"]["systemMessage"] = sm[:start] + PROMPT_NEW + sm[end:]
    return nodes


wfs = get("/workflows?limit=250")["data"]
by_name = {w["name"]: w for w in wfs}
if CHAT_WF not in by_name:
    sys.exit(f"STOP: no workflow {CHAT_WF!r} on {HOST}")

if "--print-prompt" in sys.argv:
    live = get(f"/workflows/{by_name[CHAT_WF]['id']}")
    print(node(plan(live), "AI Agent")["parameters"]["options"]["systemMessage"], end="")
    sys.exit(0)

if RESTORE:
    if not APPLY:
        sys.exit("Restore is a write: add --apply.")
    for f in os.listdir(RESTORE):
        old = json.load(open(os.path.join(RESTORE, f), encoding="utf-8"))
        live = get(f"/workflows/{old['id']}")
        back = put_workflow(old["id"], live, old["nodes"], old["connections"])
        # Back on (or off) as it was in the backup, not as it is now: a deploy that failed after
        # switching Catch Chat off must not stay off after its restore
        if old["active"] and not back["active"]:
            if HOST == "pi":
                api.grant_pi_writes({("POST", f"/workflows/{old['id']}/activate"): 1}, time.time() + 600)
            write("POST", f"/workflows/{old['id']}/activate")
            back = get(f"/workflows/{old['id']}")
        want = {n["name"]: (n["parameters"], n.get("alwaysOutputData"), n.get("onError")) for n in old["nodes"]}
        ok = back["active"] == old["active"] and len(back["nodes"]) == len(old["nodes"]) and all(
            want.get(x["name"]) == (x["parameters"], x.get("alwaysOutputData"), x.get("onError")) for x in back["nodes"])
        print(f"restored {old['name']} ({old['id']}): read-back {'OK' if ok else 'MISMATCH'} (active={back['active']})")
        if not ok:
            sys.exit("STOP: the restore didn't read back as the backup; check the workflow in n8n")
    sys.exit("Restore done.")

backup_dir = os.path.join(HERE, "drafts", f"recent_lake_backup_{HOST}_{STAMP}")
os.makedirs(backup_dir)
live = get(f"/workflows/{by_name[CHAT_WF]['id']}")
json.dump(live, open(os.path.join(backup_dir, f"{live['id']}.json"), "w", encoding="utf-8"), indent=1)
nodes = plan(live)
old_nodes = {n["name"]: n for n in live["nodes"]}
for n in nodes:
    o = old_nodes[n["name"]]
    if n["parameters"] != o["parameters"] or (n.get("alwaysOutputData"), n.get("onError")) != (o.get("alwaysOutputData"), o.get("onError")):
        show_diff(f"{CHAT_WF} / {n['name']}", {**o["parameters"], "_alwaysOutputData": o.get("alwaysOutputData"), "_onError": o.get("onError")},
                  {**n["parameters"], "_alwaysOutputData": n.get("alwaysOutputData"), "_onError": n.get("onError")})
print(f"\nBackup: {backup_dir}")
if not APPLY:
    sys.exit(f"Dry run on {HOST}: nothing changed.")
if nodes == live["nodes"]:
    sys.exit(f"{HOST} {CHAT_WF}: already up to date")
back = put_workflow(live["id"], live, nodes, live["connections"])
want = {n["name"]: (n["parameters"], n.get("alwaysOutputData"), n.get("onError")) for n in nodes}
ok = len(back["nodes"]) == len(nodes) and back["active"] == live["active"] \
    and all(want.get(x["name"]) == (x["parameters"], x.get("alwaysOutputData"), x.get("onError")) for x in back["nodes"])
print(f"{HOST} {CHAT_WF} ({live['id']}): read-back {'OK' if ok else 'MISMATCH'} (active={back['active']})")
if not ok:
    sys.exit(f"STOP: restore with --restore {backup_dir} --apply")
print(f"Done. Undo: --restore {backup_dir} --apply")
