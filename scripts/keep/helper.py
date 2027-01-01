"""Talks to Google Keep for scripts/keep-sync.ts, and does nothing else.

One JSON request on stdin, one JSON answer on stdout. Secrets come in on stdin, never as arguments,
and no error is printed with its message, which could quote one. The Keep shopping list is an open
list titled "shopping" or "Shopping list", whatever its capitals and the spaces at its ends.

Google sends every note, so nothing of one may get out of this process but the shopping list's
lines: whatever the libraries print or log goes nowhere, and no core dump is made.

  {"op": "list",  "email", "token", "device"}           the unticked lines of the Keep shopping list
  {"op": "clear", "email", "token", "device", "items"}  deletes those lines, if they still say the same
  {"op": "sign-in", "email", "code", "device"}          turns a one-time sign-in code into the master token
"""

import ctypes
import json
import os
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


def send_only(api, ids):
    """Google is sent no label, and no node but these, whatever the library takes to be changed."""
    send = api.changes
    api.changes = lambda nodes=None, labels=None, **more: send(nodes=[n for n in nodes or [] if n["id"] in ids], **more)


def run(request):
    # PR_SET_DUMPABLE: a crash writes no memory to disk. Without that, no note is read.
    if ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) != 0:
        return {"error": "unguarded"}
    if request["op"] == "sign-in":
        answer = gpsoauth.exchange_token(request["email"], request["code"], request["device"])
        if "Token" not in answer:
            return {"error": "rejected"}
        return {"token": answer["Token"], **({"email": answer["Email"]} if answer.get("Email") else {})}

    keep = gkeepapi.Keep()
    ours = set()  # none while reading
    send_only(keep._keep_api, ours)
    keep.authenticate(request["email"], request["token"], device_id=request["device"])
    found = lists(keep)
    if not found:
        return {"error": "list-not-found"}
    if request["op"] == "list":
        return {"items": [{"id": i.id, "text": i.text} for note in found for i in note.items if not i.checked]}
    wanted = {item["id"]: item["text"] for item in request["items"]}
    for note in found:
        ours.update([note.id, *(item.id for item in note.items)])
        for item in list(note.items):
            if wanted.get(item.id) == item.text:
                item.delete()
    keep.sync()
    return {"cleared": True}


# Only these two reach the sync. A library's warning can quote a note.
answer, said = os.fdopen(os.dup(1), "w"), os.fdopen(os.dup(2), "w")
nowhere = os.open(os.devnull, os.O_WRONLY)
os.dup2(nowhere, 1)
os.dup2(nowhere, 2)

try:
    result = run(json.load(sys.stdin))
except gkeepapi.exception.LoginException:
    result = {"error": "rejected"}
except BaseException as thrown:  # the class only: a message can quote a note or what was sent
    print(type(thrown).__name__, file=said, flush=True)
    result = {"error": "failed"}
json.dump(result, answer)
answer.flush()
