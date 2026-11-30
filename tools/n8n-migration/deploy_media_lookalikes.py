"""Media page, Look-alikes tab: create its webhook (board: "Media page: Look-alikes tab").

  Gillbert - Media - POST Look-alikes   POST gillbert/catch-media/lookalikes   SELECT media_lookalikes($1::jsonb)

Built like the gear endpoints (gear/deploy_gear_endpoints.py, whose builder this uses): the
server's own access check, one Postgres call with the request as a bound parameter, the reply.
Needs scripts/media/01_lookalike_keeps.sql first.

  python -I -X utf8 deploy_media_lookalikes.py                    Staging dry run
  python -I -X utf8 deploy_media_lookalikes.py --apply            Staging: create + publish (Kurt's OK)
  python -I -X utf8 deploy_media_lookalikes.py --prod [--apply]   production: ONLY at release, Kurt's separate OK

Only creates it if it isn't on the server yet. Undo: deactivate it. Nothing existing changes.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "gear"))
import deploy_gear_endpoints as G  # noqa: E402  (its builder and helpers; same --apply / --prod flags)

IDS_FILE = os.path.join(HERE, f"deployed_ids_{G.HOST}.json")
ENDPOINT = {
    "name": "Gillbert - Media - POST Look-alikes",
    "method": "POST", "path": "gillbert/catch-media/lookalikes", "template": G.TEMPLATE_POST,
    "node": "Look-alikes",
    "sql": "SELECT media_lookalikes($1::jsonb) AS result;",
    "params": "={{ [ JSON.stringify($('Inbound Request').item.json.body ?? {}) ] }}",
    "failed": '{"success": false, "message": "Unable to save that. Please try again."}',
    "note": "## Media: Look-alikes\nThe Media page's Look-alikes tab. `list` answers the pairs an admin chose "
            "to keep; `keep` remembers a group so it doesn't come back. The page finds the look-alikes "
            "itself. Logic: `media_lookalikes()` in the database (scripts/media/01).",
}

if __name__ == "__main__":
    by_name = {w["name"]: w for w in G.get("/workflows?limit=250")["data"]}
    if ENDPOINT["name"] in by_name:
        sys.exit(f"Already on {G.HOST}: {by_name[ENDPOINT['name']]['id']}. Nothing to do.")
    if G.TEMPLATE_POST not in by_name or G.TEMPLATE_GET not in by_name:
        sys.exit(f"STOP: templates not found on {G.HOST}")
    template = G.get(f"/workflows/{by_name[G.TEMPLATE_POST]['id']}")
    get_tpl = G.get(f"/workflows/{by_name[G.TEMPLATE_GET]['id']}")
    pg_cred = next(n["credentials"] for n in get_tpl["nodes"] if n["type"] == "n8n-nodes-base.postgres")
    wf = G.build(ENDPOINT, template, pg_cred)
    if problems := G.check(wf):
        sys.exit(f"STOP: {problems}")
    print(f"== {wf['name']}: POST {ENDPOINT['path']}, {len(wf['nodes'])} nodes, "
          f"credential {[v['name'] for v in pg_cred.values()]}")
    if not G.APPLY:
        sys.exit(f"dry run: nothing written to {G.HOST}")
    tag = next((t for t in G.get("/tags?limit=250")["data"] if t["name"] == G.GILLBERT_TAG), None)
    made = G.write("POST", "/workflows", wf)
    ids = json.load(open(IDS_FILE, encoding="utf-8")) if os.path.exists(IDS_FILE) else {}
    ids[wf["name"]] = made["id"]
    json.dump(ids, open(IDS_FILE, "w", encoding="utf-8"), indent=1)
    if tag:
        G.write("PUT", f"/workflows/{made['id']}/tags", [{"id": tag["id"]}])
    G.write("POST", f"/workflows/{made['id']}/activate")
    back = G.get(f"/workflows/{made['id']}")
    print(f"created + published {wf['name']}: {made['id']}, active={back.get('active')}, checks {G.check(back) or 'ok'}")
