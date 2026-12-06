"""Each chat points to the other (board: "Chats: each chat points to the other").

Changes only the AI Agent's instructions in two existing workflows; no nodes, wiring or data:
  Gillbert - Catch Chat              a record-book question gets a short pointer to Ask Gillbert,
                                     and the catch in progress stays exactly as it was
  Gillbert - POST - Ask Gillbert     a fish to log gets a pointer to Catch Chat (its old line
                                     pointed to "Chat with Gillbert", a name the app no longer uses)
Each reply names the other chat in so many words; the page turns that name into a link
(catch-chat.js, ask-gillbert.js).

  python -I -X utf8 deploy_chat_crosslinks.py                    Staging dry run: backups + the new text
  python -I -X utf8 deploy_chat_crosslinks.py --apply            Staging (Kurt's OK)
  python -I -X utf8 deploy_chat_crosslinks.py --prod [--apply]   production: ONLY at release, Kurt's separate OK
  python -I -X utf8 deploy_chat_crosslinks.py [--prod] --restore <backup dir>
A re-run is safe: a change already in place is skipped. Backups go to gear/drafts/ (not committed).
"""
import copy, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "gear"))
import deploy_gear_photos as P  # noqa: E402  (get, put_workflow; same --apply / --prod flags)

RESTORE = sys.argv[sys.argv.index("--restore") + 1] if "--restore" in sys.argv else None

CATCH_ANCHOR = "Unclear input:\nDon't guess."
CATCH_ADD = """Questions about the record book (who's leading, how many fish, the biggest one, records, gear rankings):
That's not your job: Ask Gillbert has the whole record book. Point them there in one short, friendly
line that uses the exact words "Ask Gillbert" (the app turns them into a link). If a catch is in
progress, invite them back to it; if not, ask if they've got a fish for you.
"That's one for Ask Gillbert, my record-book twin. Meanwhile, how long was that walleye?"
A question never changes the catch: return extracted and conversation_status exactly as they are in
STATE. If the message has a catch AND a question, handle the catch and mention Ask Gillbert for the rest.

"""

ASK_OLD = '- You cannot log, edit, or delete catches — direct the user to "Chat with Gillbert" for that\n'
ASK_NEW = ('- You cannot log, edit, or delete catches. If they tell you about a fish they just caught or want '
           'to log one, enjoy it with them for a moment, then send them to Catch Chat to log it, using the '
           'exact words "Catch Chat" (the app turns them into a link). To fix or delete a catch: open it from '
           'the Catches page.\n')

PLANS = [
    ("Gillbert - Catch Chat", CATCH_ANCHOR, CATCH_ADD + CATCH_ANCHOR, "Questions about the record book"),
    ("Gillbert - POST - Ask Gillbert", ASK_OLD, ASK_NEW, 'send them to Catch Chat to log it'),
]


def plan(live, old, new, marker):
    nodes = copy.deepcopy(live["nodes"])
    agent = next(n for n in nodes if n["name"] == "AI Agent")
    opts = agent["parameters"]["options"]
    if marker in opts["systemMessage"]:
        return None                                          # already in place
    if opts["systemMessage"].count(old) != 1:
        sys.exit(f"STOP: {live['name']}: its instructions aren't what this script expects")
    opts["systemMessage"] = opts["systemMessage"].replace(old, new)
    return nodes


if __name__ == "__main__":
    by_name = {w["name"]: w for w in P.get("/workflows?limit=250")["data"]}
    if RESTORE:
        for f in sorted(os.listdir(RESTORE)):
            old = json.load(open(os.path.join(RESTORE, f), encoding="utf-8"))
            back = P.put_workflow(old["id"], P.get(f"/workflows/{old['id']}"), old["nodes"], old["connections"])
            print(f"restored {old['name']} ({old['id']}) active={back['active']}")
        sys.exit("Restore done.")
    backup_dir = os.path.join(HERE, "gear", "drafts", f"chat_crosslinks_backup_{P.HOST}_{P.STAMP}")
    todo = []
    for name, old, new, marker in PLANS:
        if name not in by_name:
            sys.exit(f"STOP: {name!r} not found on {P.HOST}")
        live = P.get(f"/workflows/{by_name[name]['id']}")
        nodes = plan(live, old, new, marker)
        if nodes is None:
            print(f"{name}: already up to date")
            continue
        os.makedirs(backup_dir, exist_ok=True)
        json.dump(live, open(os.path.join(backup_dir, f"{live['id']}.json"), "w", encoding="utf-8"), indent=1)
        print(f"== {name} ({live['id']}, active={live['active']}): AI Agent instructions")
        print("   - " + old.strip().replace("\n", "\n     "))
        print("   + " + new.strip().replace("\n", "\n     "))
        todo.append((live, nodes))
    if not todo:
        sys.exit(f"Nothing to change on {P.HOST}.")
    print(f"Backup: {backup_dir}")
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
