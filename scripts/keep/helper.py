"""Talks to Google Keep for scripts/keep-sync.ts, and does nothing else.

One JSON request on stdin, one JSON answer on stdout. Secrets come in on stdin, never as arguments,
and no error is printed with its message, which could quote one. The Keep shopping list is an open
list titled "shopping" or "Shopping list", whatever its capitals and the spaces at its ends.

  {"op": "list",  "email", "token", "device"}           the unticked lines of the Keep shopping list
  {"op": "clear", "email", "token", "device", "items"}  deletes those lines, if they still say the same
  {"op": "sign-in", "email", "code", "device"}          turns a one-time sign-in code into the master token
"""

import json
import sys

import gkeepapi
import gpsoauth

LIST_TITLES = ("shopping", "shopping list")


def lists(keep):
    return [
        note
        for note in keep.all()
        if isinstance(note, gkeepapi.node.List)
        and not note.trashed
        and not note.archived
        and note.title.strip().lower() in LIST_TITLES
    ]


def run(request):
    if request["op"] == "sign-in":
        answer = gpsoauth.exchange_token(request["email"], request["code"], request["device"])
        if "Token" not in answer:
            return {"error": "rejected"}
        return {"token": answer["Token"], **({"email": answer["Email"]} if answer.get("Email") else {})}

    keep = gkeepapi.Keep()
    keep.authenticate(request["email"], request["token"], device_id=request["device"])
    found = lists(keep)
    if not found:
        return {"error": "list-not-found"}
    if request["op"] == "list":
        return {"items": [{"id": i.id, "text": i.text} for note in found for i in note.items if not i.checked]}
    wanted = {item["id"]: item["text"] for item in request["items"]}
    for note in found:
        for item in list(note.items):
            if wanted.get(item.id) == item.text:
                item.delete()
    keep.sync()
    return {"cleared": True}


try:
    result = run(json.load(sys.stdin))
except gkeepapi.exception.LoginException:
    result = {"error": "rejected"}
except Exception as thrown:  # the class only: a message can quote what was sent
    print(type(thrown).__name__, file=sys.stderr)
    result = {"error": "failed"}
json.dump(result, sys.stdout)
