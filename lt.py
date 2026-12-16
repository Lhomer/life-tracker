#!/usr/bin/env python3
"""Life Tracker command line.

Reads and writes the same Apps Script sync endpoint as the app. Trip lists are
documents at lt-prefs/trips/<id> in the prefs dataset. They are not fields on
tasks. Removing a trip deletes that one document. Task delete deletes that one
task document and nothing else.

The key is read from LT_KEY, or from the file in LT_KEY_FILE, or from
~/.config/life-tracker/key. It is never stored in this repository.

This tool does not print or rewrite EPA, OR Log, finance or research documents.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from datetime import date

API = "https://script.google.com/macros/s/AKfycbziB8HAD5Yolsb8i4YXX-NjO8bIrNcAXqySAwY_3rVNtDi-8bYVW2foQWVpPkCrZ0tm/exec?lt=1"
UID = "patrick"
TRIPS = "lt-prefs/trips"
TASKS = "data/users/" + UID
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


class LtError(Exception):
    pass


def today_iso():
    return date.today().isoformat()


def now_ms():
    return int(time.time() * 1000)


def short_date(iso):
    month = int(iso[5:7])
    day = int(iso[8:10])
    return MONTHS[month - 1] + " " + str(day)


def heading(trip):
    return "Before " + trip["name"] + " (" + short_date(trip["start"]) + " to " + short_date(trip["end"]) + ")"


def phase(trip, today):
    if trip["start"] > trip["end"]:
        return "invalid"
    if today < trip["start"]:
        return "upcoming"
    if today > trip["end"]:
        return "ended"
    return "away"


def valid_id(value):
    if not isinstance(value, str) or not value or len(value) > 80:
        return False
    return all(c.isalnum() or c in "_-" for c in value)


def valid_iso(value):
    if not isinstance(value, str) or len(value) != 10:
        return False
    try:
        y, m, d = (int(value[0:4]), int(value[5:7]), int(value[8:10]))
        return date(y, m, d).isoformat() == value
    except ValueError:
        return False


def clean_trip(raw, doc_id):
    if not isinstance(raw, dict):
        return None
    name = str(raw.get("name") or "").strip()[:200]
    start = raw.get("start")
    end = raw.get("end")
    if not valid_id(doc_id) or not name or not valid_iso(start) or not valid_iso(end) or start > end:
        return None
    task_ids = []
    seen = set()
    for item in raw.get("taskIds") or []:
        s = str(item).strip() if item is not None else ""
        if not valid_id(s) or s in seen:
            continue
        seen.add(s)
        task_ids.append(s)
        if len(task_ids) >= 500:
            break
    return {
        "id": doc_id,
        "name": name,
        "start": start,
        "end": end,
        "taskIds": task_ids,
        "createdAt": int(raw.get("createdAt") or now_ms()),
        "updatedAt": int(raw.get("updatedAt") or now_ms()),
    }


def stored_trip(trip):
    return {
        "name": trip["name"],
        "start": trip["start"],
        "end": trip["end"],
        "taskIds": list(trip["taskIds"]),
        "createdAt": trip["createdAt"],
        "updatedAt": trip["updatedAt"],
    }


def parse_task_args(repeated, comma):
    ids = []
    for part in list(repeated or []) + str(comma or "").split(","):
        s = part.strip()
        if not s:
            continue
        if not valid_id(s):
            raise LtError("Not a task id: " + s)
        if s not in ids:
            ids.append(s)
    return ids


def new_trip_id():
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    n = now_ms()
    chars = []
    while n:
        n, r = divmod(n, 36)
        chars.append(alphabet[r])
    stem = "".join(reversed(chars)) or "0"
    tail = "".join(random.choice(alphabet) for _ in range(6))
    return "trip" + stem + tail


def load_key():
    env = os.environ.get("LT_KEY", "").strip()
    if env:
        return env
    path = os.environ.get("LT_KEY_FILE") or os.path.expanduser("~/.config/life-tracker/key")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            key = fh.read().strip()
    except OSError:
        key = ""
    if not key:
        raise LtError("No Life Tracker key. Set LT_KEY, or put the key in " + path + ".")
    return key


class RepostRedirect(urllib.request.HTTPRedirectHandler):
    """Apps Script answers a POST with a redirect. Re-POST the same body."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if code not in (301, 302, 303, 307, 308):
            return None
        return urllib.request.Request(
            newurl,
            data=req.data,
            headers={"Content-Type": "text/plain;charset=utf-8"},
            method="POST",
        )


def post_json(url, payload, timeout=90, opener=None):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={"Content-Type": "text/plain;charset=utf-8"},
    )
    if opener is None:
        opener = urllib.request.build_opener(RepostRedirect)
    try:
        with opener.open(req, timeout=timeout) as res:
            raw = res.read()
    except urllib.error.HTTPError as exc:
        raise LtError("Life Tracker sync failed (HTTP " + str(exc.code) + ").") from None
    except urllib.error.URLError as exc:
        raise LtError("Could not reach Life Tracker (" + str(exc.reason) + ").") from None
    try:
        body = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError):
        raise LtError("Life Tracker returned a response that was not JSON.") from None
    if not isinstance(body, dict) or not body.get("ok"):
        err = body.get("error") if isinstance(body, dict) else None
        raise LtError("Life Tracker refused the sync: " + str(err or "unknown error"))
    return body


def build_transport(url=None):
    target = url or os.environ.get("LT_API") or API

    def transport(payload):
        return post_json(target, payload)

    return transport


class Store:
    """In-memory view of tasks and trips. Other datasets are not kept."""

    def __init__(self, transport, key):
        self.transport = transport
        self.key = key
        self.revs = {}
        self.docs = {}

    def refresh(self):
        res = self.transport({"op": "sync", "key": self.key, "since": {}, "changes": []})
        self._apply(res, replace=True)
        return res

    def commit(self, changes):
        res = self.transport({"op": "sync", "key": self.key, "since": self.revs, "changes": changes})
        self._apply(res, replace=False)
        return res

    def _apply(self, res, replace):
        data = res.get("data") or {}
        if replace:
            self.docs = {}
        for ds, block in data.items():
            if ds not in ("tasks", "prefs"):
                continue
            if not isinstance(block, dict):
                continue
            if block.get("full"):
                self.docs = {p: row for p, row in self.docs.items() if row["ds"] != ds}
            for row in block.get("docs") or []:
                if not isinstance(row, list) or len(row) < 3:
                    continue
                path, doc, stamp = row[0], row[1], row[2]
                self.docs[path] = {"ds": ds, "d": doc, "t": stamp}
        for ds, rev in (res.get("revs") or {}).items():
            self.revs[ds] = rev

    def trips(self):
        found = []
        prefix = TRIPS + "/"
        for path, row in self.docs.items():
            if row["ds"] != "prefs" or row["d"] is None or not path.startswith(prefix):
                continue
            trip = clean_trip(row["d"], path[len(prefix):])
            if trip:
                trip["_t"] = row["t"]
                found.append(trip)
        found.sort(key=lambda t: (t["start"], t["name"].lower(), t["id"]))
        return found

    def tasks(self):
        found = {}
        prefix = TASKS + "/"
        for path, row in self.docs.items():
            if row["ds"] != "tasks" or row["d"] is None or not path.startswith(prefix):
                continue
            if "/" in path[len(prefix):]:
                continue
            found[path[len(prefix):]] = row
        return found

    def find_trip(self, name_or_id):
        needle = name_or_id.strip()
        trips = self.trips()
        by_id = [t for t in trips if t["id"] == needle]
        if by_id:
            return by_id[0]
        by_name = [t for t in trips if t["name"].lower() == needle.lower()]
        if len(by_name) == 1:
            return by_name[0]
        if len(by_name) > 1:
            ids = ", ".join(t["id"] for t in by_name)
            raise LtError("More than one trip is named " + needle + ". Use an id: " + ids)
        raise LtError("No trip named " + needle + ".")

    def _stamp(self, old):
        try:
            previous = int(old or 0)
        except (TypeError, ValueError):
            previous = 0
        return max(now_ms(), previous + 1)

    def write_trip(self, trip, previous_stamp):
        path = TRIPS + "/" + trip["id"]
        if not path.startswith(TRIPS + "/"):
            raise LtError("Refusing to write outside trip documents.")
        change = {"ds": "prefs", "p": path, "d": stored_trip(trip), "t": self._stamp(previous_stamp)}
        self._guard_trip([change])
        self.commit([change])
        return change

    def delete_trip(self, trip):
        path = TRIPS + "/" + trip["id"]
        change = {"ds": "prefs", "p": path, "d": None, "t": self._stamp(trip.get("_t"))}
        self._guard_trip([change])
        self.commit([change])
        return change

    def delete_task(self, task_id):
        if not valid_id(task_id):
            raise LtError("Not a task id: " + str(task_id))
        path = TASKS + "/" + task_id
        row = self.tasks().get(task_id)
        if not row:
            raise LtError("No task with id " + task_id + ". Nothing was deleted.")
        change = {"ds": "tasks", "p": path, "d": None, "t": self._stamp(row.get("t"))}
        self._guard_task_delete(change, task_id)
        self.commit([change])
        title = ""
        if isinstance(row.get("d"), dict):
            title = str(row["d"].get("title") or "")
        return change, title

    @staticmethod
    def _guard_trip(changes):
        if not changes:
            raise LtError("Refusing an empty trip write.")
        for change in changes:
            path = change.get("p") or ""
            if change.get("ds") != "prefs" or not path.startswith(TRIPS + "/"):
                raise LtError("Refusing to write outside trip documents.")
            if path.startswith(TASKS):
                raise LtError("Refusing to change a task while editing a trip.")

    @staticmethod
    def _guard_task_delete(change, task_id):
        path = TASKS + "/" + task_id
        if change.get("ds") != "tasks" or change.get("p") != path or change.get("d") is not None:
            raise LtError("Refusing a task delete that is not exactly one task document.")
        if path.startswith(TRIPS):
            raise LtError("Refusing to delete a trip while deleting a task.")


def confirm(yes, message):
    if yes:
        return
    if not sys.stdin.isatty():
        raise LtError(message + " Re-run with --yes to confirm.")
    answer = input(message + " Type yes to confirm: ").strip().lower()
    if answer != "yes":
        raise LtError("Cancelled. Nothing was changed.")


def cmd_list(store):
    today = today_iso()
    trips = store.trips()
    if not trips:
        print("No trips.")
        return
    for trip in trips:
        state = phase(trip, today)
        shown = "shown" if state in ("upcoming", "away") else "hidden"
        print(heading(trip))
        print("  id: " + trip["id"] + "  " + trip["start"] + " to " + trip["end"] + "  " + state + " (" + shown + ")")
        if trip["taskIds"]:
            known = store.tasks()
            for task_id in trip["taskIds"]:
                row = known.get(task_id)
                title = ""
                if row and isinstance(row.get("d"), dict):
                    title = "  " + str(row["d"].get("title") or "")
                else:
                    title = "  (not on the board yet)"
                print("  - " + task_id + title)
        else:
            print("  (no tasks)")


def cmd_add(store, args):
    task_ids = parse_task_args(args.task, args.tasks)
    if not valid_iso(args.start) or not valid_iso(args.end):
        raise LtError("Start and end must be dates like 2026-12-25.")
    doc_id = args.id.strip() if args.id else new_trip_id()
    if any(t["id"] == doc_id for t in store.trips()):
        raise LtError("A trip with id " + doc_id + " already exists.")
    trip = clean_trip({
        "name": args.name,
        "start": args.start,
        "end": args.end,
        "taskIds": task_ids,
        "createdAt": now_ms(),
        "updatedAt": now_ms(),
    }, doc_id)
    if not trip:
        raise LtError("The trip needs a name, and the end date has to be on or after the start date.")
    store.write_trip(trip, 0)
    print("Added " + heading(trip))
    print("id: " + trip["id"])
    print(str(len(trip["taskIds"])) + " task id(s). No task records were changed.")
    missing = [i for i in trip["taskIds"] if i not in store.tasks()]
    if missing:
        print("These ids are not on the board yet. They stay on the trip until the tasks exist:", file=sys.stderr)
        for task_id in missing:
            print("  " + task_id, file=sys.stderr)
    if phase(trip, today_iso()) == "ended":
        print("That end date is already past, so the section will not show.", file=sys.stderr)


def cmd_remove(store, args):
    trip = store.find_trip(args.name)
    confirm(args.yes, "Remove " + heading(trip) + "? Tasks stay on the board.")
    store.delete_trip(trip)
    print("Removed " + heading(trip) + ". Tasks were not deleted.")


def cmd_tasks(store, args, add):
    trip = store.find_trip(args.trip)
    ids = parse_task_args(args.task, args.tasks)
    if not ids:
        raise LtError("Name at least one task id with --task or --tasks.")
    current = list(trip["taskIds"])
    if add:
        for task_id in ids:
            if task_id not in current:
                current.append(task_id)
    else:
        current = [task_id for task_id in current if task_id not in ids]
    if current == trip["taskIds"]:
        print("No change. The trip already had those task ids." if add else "No change. Those task ids were not on the trip.")
        return
    updated = clean_trip(dict(trip, taskIds=current, updatedAt=now_ms()), trip["id"])
    if not updated:
        raise LtError("Could not update that trip.")
    store.write_trip(updated, trip.get("_t"))
    verb = "Added to" if add else "Removed from"
    print(verb + " " + heading(updated) + ": " + ", ".join(ids))
    print("The trip now has " + str(len(updated["taskIds"])) + " task id(s). No task records were changed.")


def cmd_task_delete(store, args):
    row = store.tasks().get(args.id)
    if not row:
        raise LtError("No task with id " + args.id + ". Nothing was deleted.")
    title = str(row["d"].get("title") or args.id) if isinstance(row.get("d"), dict) else args.id
    confirm(args.yes, 'Delete task "' + title + '" (' + args.id + ")?")
    store.delete_task(args.id)
    print('Deleted task "' + title + '" (' + args.id + "). No other tasks or trips were changed.")


def build_parser():
    parser = argparse.ArgumentParser(prog="lt.py", description="Life Tracker tasks and trip sections.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    trip = sub.add_parser("trip", help="List, add or remove trip sections")
    trip_sub = trip.add_subparsers(dest="trip_cmd", required=True)
    trip_sub.add_parser("list", help="List trips and their task ids")

    add = trip_sub.add_parser("add", help="Create a trip and attach task ids")
    add.add_argument("--name", required=True)
    add.add_argument("--start", required=True, help="First day, YYYY-MM-DD")
    add.add_argument("--end", required=True, help="Last day, YYYY-MM-DD, inclusive")
    add.add_argument("--task", action="append", default=[], help="Task id. Repeat for several.")
    add.add_argument("--tasks", default="", help="Comma-separated task ids")
    add.add_argument("--id", default="", help="Document id. One is generated when omitted.")

    remove = trip_sub.add_parser("remove", help="Delete a trip document. Tasks stay.")
    remove.add_argument("name", help="Trip name or id")
    remove.add_argument("--yes", action="store_true")

    tasks = trip_sub.add_parser("tasks", help="Add or remove task ids on a trip")
    tasks_sub = tasks.add_subparsers(dest="tasks_cmd", required=True)
    for name, help_text in (("add", "Add task ids"), ("remove", "Remove task ids")):
        node = tasks_sub.add_parser(name, help=help_text)
        node.add_argument("trip", help="Trip name or id")
        node.add_argument("--task", action="append", default=[])
        node.add_argument("--tasks", default="")

    task = sub.add_parser("task", help="Change one task")
    task_sub = task.add_subparsers(dest="task_cmd", required=True)
    delete = task_sub.add_parser("delete", help="Delete one task by id")
    delete.add_argument("id")
    delete.add_argument("--yes", action="store_true")
    return parser


def main(argv=None, transport=None, key=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if key is None:
            key = load_key()
        if transport is None:
            transport = build_transport()
        store = Store(transport, key)
        store.refresh()
        if args.cmd == "trip" and args.trip_cmd == "list":
            cmd_list(store)
        elif args.cmd == "trip" and args.trip_cmd == "add":
            cmd_add(store, args)
        elif args.cmd == "trip" and args.trip_cmd == "remove":
            cmd_remove(store, args)
        elif args.cmd == "trip" and args.trip_cmd == "tasks":
            cmd_tasks(store, args, add=args.tasks_cmd == "add")
        elif args.cmd == "task" and args.task_cmd == "delete":
            cmd_task_delete(store, args)
        else:
            parser.error("Unknown command")
    except LtError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
