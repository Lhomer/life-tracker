"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const trips = require("../trips.js");

const punta = {
  id: "trip-punta",
  name: "Punta Cana",
  start: "2026-12-25",
  end: "2027-01-01",
  taskIds: ["s4-28", "tmxd76865u27s9e", "s4-28", "not a valid id", ""],
  createdAt: 10,
  updatedAt: 20,
  extra: "dropped",
};

function cleaned() {
  return trips.clean(punta);
}

assert.strictEqual(trips.heading(cleaned()), "Before Punta Cana (Dec 25 to Jan 1)");
assert.strictEqual(trips.phase(cleaned(), "2026-12-16"), "upcoming");
assert.strictEqual(trips.phase(cleaned(), "2026-12-25"), "away");
assert.strictEqual(trips.phase(cleaned(), "2027-01-01"), "away");
assert.strictEqual(trips.phase(cleaned(), "2027-01-02"), "ended");
assert.strictEqual(trips.isActive(cleaned(), "2026-12-16"), true);
assert.strictEqual(trips.isActive(cleaned(), "2027-01-01"), true);
assert.strictEqual(trips.isActive(cleaned(), "2027-01-02"), false);

const c = cleaned();
assert.deepStrictEqual(c.taskIds, ["s4-28", "tmxd76865u27s9e"]);
assert.strictEqual(c.extra, undefined);
assert.strictEqual(trips.clean({ id: "tripx", name: "Bad", start: "2026-12-25", end: "2026-12-01", taskIds: [] }), null);
assert.strictEqual(trips.clean({ id: "tripx", name: " ", start: "2026-12-25", end: "2027-01-01", taskIds: [] }), null);
assert.strictEqual(trips.clean(null), null);

const added = trips.withTask(c, "s3-14", true);
assert.deepStrictEqual(added.taskIds, ["s4-28", "tmxd76865u27s9e", "s3-14"]);
assert.deepStrictEqual(c.taskIds, ["s4-28", "tmxd76865u27s9e"]);
const removed = trips.withTask(added, "s4-28", false);
assert.deepStrictEqual(removed.taskIds, ["tmxd76865u27s9e", "s3-14"]);
assert.deepStrictEqual(trips.stored(c), {
  name: "Punta Cana",
  start: "2026-12-25",
  end: "2027-01-01",
  taskIds: ["s4-28", "tmxd76865u27s9e"],
  createdAt: 10,
  updatedAt: 20,
});
assert.strictEqual(trips.COLLECTION, "lt-prefs/trips");

const root = path.join(__dirname, "..");
const sync = fs.readFileSync(path.join(root, "lt-sync.js"), "utf8");
assert.match(sync, /if \(p\.indexOf\("lt-prefs\/"\) === 0\) return "prefs"/);

const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const cleanFn = html.match(/function clean\(t\) \{[\s\S]*?\n  \}/);
assert.ok(cleanFn, "task clean() should stay in index.html");
for (const field of ["title", "tier", "due", "notes", "details", "done", "createdAt", "updatedAt", "completedAt"]) {
  assert.match(cleanFn[0], new RegExp("\\b" + field + "\\b"));
}
assert.doesNotMatch(cleanFn[0], /taskIds|trip/);
assert.match(html, /tripStore\.remove\(trip\.id\)/);
assert.match(html, /Before \$\{window\.TripEngine\.heading\(trip\)\}|TripEngine\.heading\(trip\)/);

const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
assert.match(sw, /trips\.js/);
assert.doesNotMatch(sw, /93723bfb15|c4e8a91b27/);
assert.match(sw, /const VERSION = "e6b14c8a30"/);

console.log("trips.test.js ok");
