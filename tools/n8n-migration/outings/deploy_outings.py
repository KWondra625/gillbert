"""Outings: create the three outing webhooks.

  Gillbert - Outings - GET Outing     GET  gillbert/outings/get    SELECT outing_get($1::jsonb)    one outing, or today's
  Gillbert - Outings - GET Outings    GET  gillbert/outings/list   SELECT outings_list($1::jsonb)  the Logbook, season scores
  Gillbert - Outings - POST Outing    POST gillbert/outings/save   SELECT outing_save($1::jsonb)   flags, milestones, crew, lines

Built exactly like the gear endpoints (their builder is used here): the server's own access check,
one Postgres call with the request as a bound parameter ($1), never SQL text, then the reply.
The logic lives in scripts/outings/01_outings.sql, which must be on that server first.

  python -I -X utf8 outings/deploy_outings.py                    Staging dry run: builds them, writes nothing
  python -I -X utf8 outings/deploy_outings.py --apply            Staging: create + publish (Kurt's OK)
  python -I -X utf8 outings/deploy_outings.py --prod [--apply]   production: ONLY at release, with Kurt's separate OK

Only the endpoints not yet on the server are created. Nothing existing changes.
Undo: deactivate the new workflows (the API helper never deletes).
Created ids go to outings/deployed_ids_<host>.json; drafts to outings/drafts/ (not committed).
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "gear"))
import deploy_gear_endpoints as G  # noqa: E402  (build, check, get, write; same --apply / --prod flags)

IDS_FILE = os.path.join(HERE, f"deployed_ids_{G.HOST}.json")
DRAFTS = os.path.join(HERE, "drafts")
LOAD_FAILED = '{"success": false, "message": "Unable to load the outing. Please try again."}'
SAVE_FAILED = '{"success": false, "message": "Unable to save that. Please try again."}'
QUERY = "={{ [ JSON.stringify($('Inbound Request').item.json.query ?? {}) ] }}"
BODY = "={{ [ JSON.stringify($('Inbound Request').item.json.body ?? {}) ] }}"

ENDPOINTS = [
    {
        "name": "Gillbert - Outings - GET Outing",
        "method": "GET", "path": "gillbert/outings/get", "template": G.TEMPLATE_GET,
        "node": "Get Outing",
        # ?lakeId=&date= : that outing; no lakeId: that day's (today's) outings for the home card
        "sql": "SELECT outing_get($1::jsonb) AS result;",
        "params": QUERY,
        "failed": LOAD_FAILED,
        "note": "## Outings: one outing\n`?lakeId=&date=` gives that lake-day: score, crew, catches, missed flags, "
                "milestones and the crew logbook. No lakeId: today's outings, for the home card. "
                "Logic: `outing_get()` in the database (scripts/outings/01).",
    },
    {
        "name": "Gillbert - Outings - GET Outings",
        "method": "GET", "path": "gillbert/outings/list", "template": G.TEMPLATE_GET,
        "node": "Get Outings",
        "sql": "SELECT outings_list($1::jsonb) AS result;",
        "params": QUERY,
        "failed": LOAD_FAILED,
        "note": "## Outings: the Logbook\nEvery outing between `?from=&to=` (both optional), newest first, with "
                "the crew's and each angler's score. Logic: `outings_list()` in the database (scripts/outings/01).",
    },
    {
        "name": "Gillbert - Outings - POST Outing",
        "method": "POST", "path": "gillbert/outings/save", "template": G.TEMPLATE_POST,
        "node": "Save Outing",
        "sql": "SELECT outing_save($1::jsonb) AS result;",
        "params": BODY,
        "failed": SAVE_FAILED,
        "note": "## Outings: save\nOne call, one transaction: start, missed flag (+ edit / undo), milestone, ice, "
                "crew add / remove, logbook line. `outing_save()` in the database checks who may do what and "
                "answers with the fresh outing, or a message the page shows as is.",
    },
]


def create(wf, tag, ids):
    made = G.write("POST", "/workflows", wf)
    ids[wf["name"]] = made["id"]
    json.dump(ids, open(IDS_FILE, "w", encoding="utf-8"), indent=1)   # saved as we go
    if tag:
        G.write("PUT", f"/workflows/{made['id']}/tags", [{"id": tag["id"]}])
    G.write("POST", f"/workflows/{made['id']}/activate")
    back = G.get(f"/workflows/{made['id']}")
    print(f"created + published {wf['name']}: {made['id']}, active={back.get('active')}, "
          f"checks {G.check(back) or 'ok'}")


if __name__ == "__main__":
    by_name = {w["name"]: w for w in G.get("/workflows?limit=250")["data"]}
    if have := [ep["name"] for ep in ENDPOINTS if ep["name"] in by_name]:
        print(f"already on {G.HOST}, left as they are: {have}")
    todo = [ep for ep in ENDPOINTS if ep["name"] not in by_name]
    if not todo:
        sys.exit(f"Nothing to create on {G.HOST}.")
    full = {}
    for t in (G.TEMPLATE_GET, G.TEMPLATE_POST):
        if t not in by_name:
            sys.exit(f"STOP: template {t!r} not found on {G.HOST}")
        full[t] = G.get(f"/workflows/{by_name[t]['id']}")
    pg_cred = next(n["credentials"] for n in full[G.TEMPLATE_GET]["nodes"] if n["type"] == "n8n-nodes-base.postgres")

    os.makedirs(DRAFTS, exist_ok=True)
    built = []
    for ep in todo:
        wf = G.build(ep, full[ep["template"]], pg_cred)
        if problems := G.check(wf):
            sys.exit(f"STOP: {ep['name']}: {problems}")
        out = os.path.join(DRAFTS, f"{ep['node'].lower().replace(' ', '-')}_{G.HOST}_{G.STAMP}.json")
        json.dump(wf, open(out, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"== {ep['name']}: {ep['method']} {ep['path']}, {len(wf['nodes'])} nodes, "
              f"credential {[v['name'] for v in pg_cred.values()]}; draft {os.path.relpath(out, HERE)}")
        built.append(wf)

    if not G.APPLY:
        sys.exit(f"dry run: nothing written to {G.HOST}")
    tag = next((t for t in G.get("/tags?limit=250")["data"] if t["name"] == G.GILLBERT_TAG), None)
    ids = json.load(open(IDS_FILE, encoding="utf-8")) if os.path.exists(IDS_FILE) else {}
    for wf in built:
        create(wf, tag, ids)
