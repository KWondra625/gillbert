"""Chat History (#17): the two webhooks the admin page reads, and Ask Gillbert's per-chat record.

  --part endpoints   creates two webhooks (built like the gear endpoints, whose builder this uses):
      Gillbert - Chats - GET Chat List   GET gillbert/chats/list           SELECT chat_history_list()
      Gillbert - Chats - GET Chat        GET gillbert/chats/get?key=…      SELECT chat_history_get($1)
    Only creates what isn't on the server yet. Undo: deactivate them. Nothing existing changes.

  --part ask         changes one existing workflow, "Gillbert - POST - Ask Gillbert": one more
    Postgres node, "Record Chat", on the branch after the access check. It runs
    SELECT ask_gillbert_chat_seen($1, $2) (bound params: the chat id and the logged-in angler)
    and goes nowhere after. It sits below the reply path, so n8n runs it after the reply is
    sent, and it is set to carry on when it fails: a failed record never stops a reply.
    Backed up first; --restore <backup dir> puts it back.

  python -I -X utf8 chats/deploy_chat_history.py --part endpoints            Staging dry run
  python -I -X utf8 chats/deploy_chat_history.py --part endpoints --apply    Staging (Kurt's OK)
  python -I -X utf8 chats/deploy_chat_history.py --part ask [--apply]        same for Ask Gillbert
  python -I -X utf8 chats/deploy_chat_history.py --restore <backup dir>
  --prod: production, ONLY at release with Kurt's separate OK.
Needs scripts/chats/01_chat_history.sql on that server first.
"""
import copy, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "gear"))
import deploy_gear_endpoints as G  # noqa: E402  (builder, check; same --apply / --prod flags)
import deploy_gear_photos as P     # noqa: E402  (put_workflow)

PART = sys.argv[sys.argv.index("--part") + 1] if "--part" in sys.argv else None
RESTORE = sys.argv[sys.argv.index("--restore") + 1] if "--restore" in sys.argv else None
IDS_FILE = os.path.join(HERE, f"deployed_ids_{G.HOST}.json")
DRAFTS = os.path.join(HERE, "drafts")
LOAD_FAILED = '{"success": false, "message": "Unable to load chats. Please try again."}'

ENDPOINTS = [
    {
        "name": "Gillbert - Chats - GET Chat List",
        "method": "GET", "path": "gillbert/chats/list", "template": G.TEMPLATE_GET,
        "node": "Get Chat List",
        "sql": "SELECT chat_history_list() AS result;",
        "params": None,
        "failed": LOAD_FAILED,
        "note": "## Chat History: list (admin)\nEvery Catch Chat and Ask Gillbert chat, newest first: who, when, "
                "how many messages, the first thing said, and the outcome (catches logged, open, left open). "
                "Logic: `chat_history_list()` in the database (scripts/chats/01).",
    },
    {
        "name": "Gillbert - Chats - GET Chat",
        "method": "GET", "path": "gillbert/chats/get", "template": G.TEMPLATE_GET,
        "node": "Get Chat",
        # ?key=catch_conversation_… or ask_gillbert_conversation_…; the database checks its shape
        "sql": "SELECT chat_history_get($1) AS result;",
        "params": "={{ [ String($('Inbound Request').item.json.query.key ?? '') ] }}",
        "failed": LOAD_FAILED,
        "note": "## Chat History: one chat (admin)\nThe messages as said (no workflow wrapping), with times "
                "where known and, for Catch Chat, what Gillbert picked up each turn. "
                "Logic: `chat_history_get()` in the database (scripts/chats/01).",
    },
]

ASK = "Gillbert - POST - Ask Gillbert"
RECORD = "Record Chat"
RECORD_SQL = "SELECT ask_gillbert_chat_seen($1, $2) AS recorded;"
RECORD_PARAMS = ("={{ [ String($('Set Context').item.json.session_id ?? ''), "
                 "String($('Set Context').item.json.logged_in_angler_id ?? '') ] }}")


def endpoints():
    by_name = {w["name"]: w for w in G.get("/workflows?limit=250")["data"]}
    if have := [ep["name"] for ep in ENDPOINTS if ep["name"] in by_name]:
        print(f"already on {G.HOST}, left as they are: {have}")
    todo = [ep for ep in ENDPOINTS if ep["name"] not in by_name]
    if not todo:
        sys.exit(f"Nothing to create on {G.HOST}.")
    if G.TEMPLATE_GET not in by_name:
        sys.exit(f"STOP: template {G.TEMPLATE_GET!r} not found on {G.HOST}")
    template = G.get(f"/workflows/{by_name[G.TEMPLATE_GET]['id']}")
    pg_cred = next(n["credentials"] for n in template["nodes"] if n["type"] == "n8n-nodes-base.postgres")
    built = []
    for ep in todo:
        wf = G.build(ep, template, pg_cred)
        if problems := G.check(wf):
            sys.exit(f"STOP: {ep['name']}: {problems}")
        print(f"== {ep['name']}: {ep['method']} {ep['path']}, {len(wf['nodes'])} nodes, "
              f"credential {[v['name'] for v in pg_cred.values()]}")
        built.append(wf)
    if not G.APPLY:
        sys.exit(f"dry run: nothing written to {G.HOST}")
    tag = next((t for t in G.get("/tags?limit=250")["data"] if t["name"] == G.GILLBERT_TAG), None)
    ids = json.load(open(IDS_FILE, encoding="utf-8")) if os.path.exists(IDS_FILE) else {}
    for wf in built:
        made = G.write("POST", "/workflows", wf)
        ids[wf["name"]] = made["id"]
        json.dump(ids, open(IDS_FILE, "w", encoding="utf-8"), indent=1)   # saved as we go
        if tag:
            G.write("PUT", f"/workflows/{made['id']}/tags", [{"id": tag["id"]}])
        G.write("POST", f"/workflows/{made['id']}/activate")
        back = G.get(f"/workflows/{made['id']}")
        print(f"created + published {wf['name']}: {made['id']}, active={back.get('active')}, "
              f"checks {G.check(back) or 'ok'}")


def plan_ask(live):
    nodes = copy.deepcopy(live["nodes"])
    by = {n["name"]: n for n in nodes}
    if RECORD in by:
        return None
    for need in ("Set Context", "Is Authorized?", "Lookup Chatting Angler", "Respond to Webhook"):
        assert need in by, f"{need!r} isn't in {ASK}: not the workflow this script expects"
    lookup = by["Lookup Chatting Angler"]
    assert "Full Access" in json.dumps(lookup["credentials"]), "Lookup Chatting Angler isn't on the Full Access login"
    assert (live.get("settings") or {}).get("executionOrder") == "v1", "execution order isn't v1"
    auth_out = live["connections"]["Is Authorized?"]["main"][0]
    assert [c["node"] for c in auth_out] == ["Lookup Chatting Angler"], "Is Authorized? (true) isn't wired as expected"
    # Lowest node on the canvas: n8n (v1 order) runs branches top to bottom, so this goes after the reply
    low = max(n["position"][1] for n in nodes)
    nodes.append({
        "id": G.nid(), "name": RECORD, "type": "n8n-nodes-base.postgres", "typeVersion": lookup["typeVersion"],
        "position": [lookup["position"][0], low + 240], "credentials": copy.deepcopy(lookup["credentials"]),
        "onError": "continueRegularOutput",
        "notes": "Chat History (#17): who / started / last message for this chat. Runs after the reply; "
                 "a failure here never stops Ask Gillbert.",
        "parameters": {"operation": "executeQuery", "query": RECORD_SQL,
                       "options": {"queryReplacement": RECORD_PARAMS}},
    })
    conns = copy.deepcopy(live["connections"])
    conns["Is Authorized?"]["main"][0].append({"node": RECORD, "type": "main", "index": 0})
    return nodes, conns


def ask():
    by_name = {w["name"]: w for w in G.get("/workflows?limit=250")["data"]}
    if ASK not in by_name:
        sys.exit(f"STOP: {ASK!r} not found on {G.HOST}")
    live = G.get(f"/workflows/{by_name[ASK]['id']}")
    planned = plan_ask(live)
    if planned is None:
        sys.exit(f"{ASK} on {G.HOST}: already has {RECORD}")
    nodes, conns = planned
    backup_dir = os.path.join(DRAFTS, f"ask_gillbert_backup_{G.HOST}_{G.STAMP}")
    os.makedirs(backup_dir)
    json.dump(live, open(os.path.join(backup_dir, f"{live['id']}.json"), "w", encoding="utf-8"), indent=1)
    print(f"== {ASK} ({live['id']}, active={live['active']}): {len(live['nodes'])} -> {len(nodes)} nodes")
    print(f"   + {RECORD}: {RECORD_SQL}  (on error: carry on; nothing after it)")
    print(f"   + Is Authorized? (true) -> {RECORD}, beside Lookup Chatting Angler")
    print(f"Backup: {backup_dir}")
    if not G.APPLY:
        sys.exit(f"dry run: nothing written to {G.HOST}")
    back = P.put_workflow(live["id"], live, nodes, conns)
    ok = ({n["name"]: n["parameters"] for n in back["nodes"]} == {n["name"]: n["parameters"] for n in nodes}
          and back["connections"] == conns and back["active"] == live["active"])
    print(f"{ASK} ({live['id']}): read-back {'OK' if ok else 'MISMATCH'} (active={back['active']})")
    if not ok:
        sys.exit(f"STOP: restore with --restore {backup_dir}")
    print(f"Done. Undo: --restore {backup_dir}")


if __name__ == "__main__":
    if RESTORE:
        for f in sorted(os.listdir(RESTORE)):
            old = json.load(open(os.path.join(RESTORE, f), encoding="utf-8"))
            back = P.put_workflow(old["id"], G.get(f"/workflows/{old['id']}"), old["nodes"], old["connections"])
            print(f"restored {old['name']} ({old['id']}) active={back['active']}")
        sys.exit("Restore done.")
    if PART == "endpoints":
        endpoints()
    elif PART == "ask":
        ask()
    else:
        sys.exit("Say --part endpoints or --part ask (see the top of this file).")
