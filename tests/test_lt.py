#!/usr/bin/env python3
"""CLI tests. They use a fake sync transport and never call the live Apps Script."""

import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import lt


PUNTA_IDS = [
    "s4-28",
    "tmxd76865u27s9e",
    "tmxo8idl4mv0evi",
    "tmxo8hsqr7oh7hh",
    "tmxq28tjxcnhh6c",
    "s3-14",
    "tmxniire4aq5mbx",
    "s4-06",
]


def task(title, tier=1, due=None, notes="", details="", done=False):
    return {
        "title": title,
        "tier": tier,
        "due": due,
        "notes": notes,
        "details": details,
        "done": done,
        "createdAt": 10,
        "updatedAt": 20,
        "completedAt": 30 if done else None,
    }


class FakeSync:
    def __init__(self):
        self.docs = {}
        self.revs = {"tasks": {"rev": 1, "epoch": "e"}, "prefs": {"rev": 1, "epoch": "e"}, "epa": {"rev": 1, "epoch": "e"}}
        self.calls = []
        self._seed()

    def _seed(self):
        samples = {
            "s4-28": task("Pack the checklist", 1, "2026-12-20", "venue", "contract"),
            "tmxd76865u27s9e": task("Read the brief", 2, details="chapter 3"),
            "tmxqa0hhmrhmi3k": task("Placeholder task", 1, details="placeholder"),
        }
        for task_id, body in samples.items():
            self.docs["data/users/patrick/" + task_id] = {"ds": "tasks", "d": body, "t": 100}
        self.docs["data/users/patrick/epa/entries/e1"] = {"ds": "epa", "d": {"keep": True}, "t": 100}
        self.docs["lt-prefs/tiered-tasks-showdone"] = {"ds": "prefs", "d": {"v": "0"}, "t": 50}

    def snapshot(self):
        data = {}
        for path, row in self.docs.items():
            block = data.setdefault(row["ds"], {"docs": [], "full": True})
            block["docs"].append([path, row["d"], row["t"]])
        for ds in self.revs:
            data.setdefault(ds, {"docs": [], "full": True})
        return {"ok": True, "data": data, "revs": json.loads(json.dumps(self.revs))}

    def __call__(self, payload):
        self.calls.append(json.loads(json.dumps(payload)))
        if payload.get("key") != "test-key":
            return {"ok": False, "error": "Unauthorized"}
        for change in payload.get("changes") or []:
            ds = change["ds"]
            rev = self.revs.get(ds, {"rev": 0, "epoch": "e"})
            rev = {"rev": rev["rev"] + 1, "epoch": rev["epoch"]}
            self.revs[ds] = rev
            self.docs[change["p"]] = {"ds": ds, "d": change["d"], "t": change["t"]}
        return self.snapshot()

    def task_bodies(self):
        out = {}
        for path, row in self.docs.items():
            if row["ds"] == "tasks" and row["d"] is not None and path.count("/") == 3:
                out[path.split("/")[-1]] = row["d"]
        return out


class CliTest(unittest.TestCase):
    def run_cli(self, argv, fake=None):
        fake = fake or FakeSync()
        code = lt.main(argv, transport=fake, key="test-key")
        return code, fake

    def test_add_lists_and_does_not_touch_tasks(self):
        fake = FakeSync()
        before = fake.task_bodies()
        code, fake = self.run_cli([
            "trip", "add", "--name", "Punta Cana", "--start", "2026-12-25", "--end", "2027-01-01",
            "--tasks", ",".join(PUNTA_IDS), "--id", "trip-punta",
        ], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.task_bodies(), before)
        changes = fake.calls[-1]["changes"]
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["ds"], "prefs")
        self.assertEqual(changes[0]["p"], "lt-prefs/trips/trip-punta")
        self.assertEqual(changes[0]["d"]["taskIds"], PUNTA_IDS)
        self.assertNotIn("title", changes[0]["d"])
        code, fake = self.run_cli(["trip", "list"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.calls[-1]["changes"], [])

    def test_remove_trip_leaves_tasks(self):
        fake = FakeSync()
        self.run_cli([
            "trip", "add", "--name", "Punta Cana", "--start", "2026-12-25", "--end", "2027-01-01",
            "--tasks", "s4-28,tmxd76865u27s9e", "--id", "trip-punta",
        ], fake)
        before = fake.task_bodies()
        code, fake = self.run_cli(["trip", "remove", "Punta Cana", "--yes"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.task_bodies(), before)
        change = fake.calls[-1]["changes"][0]
        self.assertEqual(change["p"], "lt-prefs/trips/trip-punta")
        self.assertIsNone(change["d"])
        self.assertTrue(all(c["p"].startswith("lt-prefs/trips/") for c in fake.calls[-1]["changes"]))

    def test_add_and_remove_task_ids(self):
        fake = FakeSync()
        self.run_cli([
            "trip", "add", "--name", "Punta Cana", "--start", "2026-12-25", "--end", "2027-01-01",
            "--task", "s4-28", "--id", "trip-punta",
        ], fake)
        before = fake.task_bodies()
        code, fake = self.run_cli(["trip", "tasks", "add", "trip-punta", "--task", "s3-14", "--tasks", "s4-06"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.docs["lt-prefs/trips/trip-punta"]["d"]["taskIds"], ["s4-28", "s3-14", "s4-06"])
        code, fake = self.run_cli(["trip", "tasks", "remove", "Punta Cana", "--task", "s3-14"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.docs["lt-prefs/trips/trip-punta"]["d"]["taskIds"], ["s4-28", "s4-06"])
        self.assertEqual(fake.task_bodies(), before)

    def test_task_delete_is_one_document(self):
        fake = FakeSync()
        before = fake.task_bodies()
        code, fake = self.run_cli(["task", "delete", "tmxqa0hhmrhmi3k", "--yes"], fake)
        self.assertEqual(code, 0)
        changes = fake.calls[-1]["changes"]
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["p"], "data/users/patrick/tmxqa0hhmrhmi3k")
        self.assertIsNone(changes[0]["d"])
        self.assertIsNone(fake.docs["data/users/patrick/tmxqa0hhmrhmi3k"]["d"])
        left = dict(before)
        del left["tmxqa0hhmrhmi3k"]
        self.assertEqual(fake.task_bodies(), left)
        self.assertEqual(fake.docs["data/users/patrick/epa/entries/e1"]["d"], {"keep": True})

    def test_task_delete_without_yes_writes_nothing(self):
        fake = FakeSync()
        code, fake = self.run_cli(["task", "delete", "s4-28"], fake)
        self.assertEqual(code, 1)
        self.assertTrue(all(not call["changes"] for call in fake.calls))
        self.assertIsNotNone(fake.docs["data/users/patrick/s4-28"]["d"])

    def test_missing_task_is_not_deleted(self):
        code, fake = self.run_cli(["task", "delete", "does-not-exist", "--yes"])
        self.assertEqual(code, 1)
        self.assertTrue(all(not call["changes"] for call in fake.calls))

    def test_old_data_without_trips_lists_none(self):
        code, fake = self.run_cli(["trip", "list"])
        self.assertEqual(code, 0)
        self.assertEqual(fake.calls[-1]["changes"], [])

    def test_guard_refuses_task_paths_on_trip_writes(self):
        with self.assertRaises(lt.LtError):
            lt.Store._guard_trip([{"ds": "tasks", "p": "data/users/patrick/s4-28", "d": None, "t": 1}])

    def test_section_window(self):
        trip = {"name": "Punta Cana", "start": "2026-12-25", "end": "2027-01-01"}
        self.assertEqual(lt.phase(trip, "2026-12-16"), "upcoming")
        self.assertEqual(lt.phase(trip, "2027-01-01"), "away")
        self.assertEqual(lt.phase(trip, "2027-01-02"), "ended")
        self.assertEqual(lt.heading(trip), "Before Punta Cana (Dec 25 to Jan 1)")


class RedirectTest(unittest.TestCase):
    def test_redirect_reposts_the_body(self):
        seen = {}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                if self.path == "/start":
                    self.send_response(302)
                    self.send_header("Location", "http://127.0.0.1:%d/finish" % self.server.server_address[1])
                    self.end_headers()
                    return
                seen["body"] = body
                seen["method"] = self.command
                payload = json.dumps({"ok": True, "data": {}, "revs": {}}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, fmt, *args):
                return

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = "http://127.0.0.1:%d/start" % server.server_address[1]
            sent = {"op": "sync", "key": "k", "since": {}, "changes": [{"p": "lt-prefs/trips/a"}]}
            body = lt.post_json(url, sent, timeout=5)
        finally:
            server.shutdown()
            server.server_close()
        self.assertTrue(body.get("ok"))
        self.assertEqual(seen["method"], "POST")
        self.assertEqual(json.loads(seen["body"].decode("utf-8")), sent)


if __name__ == "__main__":
    unittest.main()
