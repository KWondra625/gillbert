"""Webhook paths without a leading "/" (board: "Webhook CORS: strip the leading / on the 6 GET paths").

Six GET webhooks store their path as "/gillbert/...". n8n routes them the same either way (it
trims the slash), so the URLs don't change; but its allowed-origins lookup compares the stored
path exactly, so on those six the site list isn't applied. This drops the slash on every Gillbert
webhook node whose path starts with "/", and nothing else. Each changed workflow is backed up
first; --restore puts it back.

  python -I -X utf8 deploy_webhook_paths.py                      Staging dry run
  python -I -X utf8 deploy_webhook_paths.py --apply              Staging (Kurt's OK)
  python -I -X utf8 deploy_webhook_paths.py --restore <backup dir>
  --prod: production, ONLY at release with Kurt's separate OK.
Check afterwards: webhook_check.py (--prod) shows no path issues.
"""
import copy, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "gear"))
import deploy_gear_photos as P  # noqa: E402  (its helpers; same --apply / --prod flags)

WEBHOOK = "n8n-nodes-base.webhook"
RESTORE = sys.argv[sys.argv.index("--restore") + 1] if "--restore" in sys.argv else None


def plan(live):
    nodes = copy.deepcopy(live["nodes"])
    changed = []
    for n in nodes:
        path = n["parameters"].get("path", "") if n["type"] == WEBHOOK else ""
        if path.startswith("/"):
            n["parameters"]["path"] = path.lstrip("/")
            changed.append((n["name"], path, n["parameters"]["path"]))
    return nodes, changed


if __name__ == "__main__":
    if RESTORE:
        for f in sorted(os.listdir(RESTORE)):
            old = json.load(open(os.path.join(RESTORE, f), encoding="utf-8"))
            back = P.put_workflow(old["id"], P.get(f"/workflows/{old['id']}"), old["nodes"], old["connections"])
            print(f"restored {old['name']} ({old['id']}) active={back['active']}")
        sys.exit("Restore done.")

    listing = P.get("/workflows?limit=250")["data"]
    todo = []
    for w in listing:
        if not w["name"].startswith("Gillbert"):
            continue
        live = P.get(f"/workflows/{w['id']}")
        nodes, changed = plan(live)
        if changed:
            todo.append((live, nodes))
            for name, a, b in changed:
                print(f"{live['name']} ({live['id']}, active={live['active']}) · {name}: '{a}' -> '{b}'")
    if not todo:
        sys.exit(f"Nothing to change on {P.HOST}.")
    backup_dir = os.path.join(P.DRAFTS, f"webhook_paths_backup_{P.HOST}_{P.STAMP}")
    os.makedirs(backup_dir)
    for live, _ in todo:
        json.dump(live, open(os.path.join(backup_dir, f"{live['id']}.json"), "w", encoding="utf-8"), indent=1)
    print(f"{len(todo)} workflow(s). Backup: {backup_dir}")
    if not P.APPLY:
        sys.exit(f"dry run: nothing written to {P.HOST}")
    for live, nodes in todo:
        back = P.put_workflow(live["id"], live, nodes, live["connections"])
        ok = ({n["name"]: n["parameters"] for n in back["nodes"]} == {n["name"]: n["parameters"] for n in nodes}
              and back["active"] == live["active"])
        print(f"{live['name']} ({live['id']}): read-back {'OK' if ok else 'MISMATCH'} (active={back['active']})")
        if not ok:
            sys.exit(f"STOP: restore with --restore {backup_dir}")
    print(f"Done. Undo: --restore {backup_dir}")
