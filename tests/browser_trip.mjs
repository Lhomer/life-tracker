/**
 * Renders the Tasks tab against a fake sync response. Does not call the live Apps Script.
 * Run: node tests/browser_trip.mjs
 */
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const { chromium } = createRequire(import.meta.url)("playwright-core");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = "/tmp/trip-shots";
fs.mkdirSync(shots, { recursive: true });

const task = (title, tier, extra) => Object.assign({
  title, tier, due: null, notes: "", details: "", done: false, createdAt: 1, updatedAt: 1, completedAt: null,
}, extra || {});

const state = { docs: {}, revs: {}, changes: [] };
function seed() {
  const rows = {
    "data/users/patrick/s4-28": ["tasks", task("Pack the checklist", 1, { due: "2026-12-20", notes: "Call the venue", details: "Contract draft" })],
    "data/users/patrick/tmxd76865u27s9e": ["tasks", task("Read the brief", 2, { details: "Bring the list", done: true, completedAt: 2 })],
    "data/users/patrick/other": ["tasks", task("Unrelated errand", 4, { notes: "not on the trip" })],
    "lt-prefs/trips/punta": ["prefs", { name: "Punta Cana", start: "2026-12-25", end: "2027-01-01", taskIds: ["s4-28", "tmxd76865u27s9e", "not-on-board"], createdAt: 1, updatedAt: 1 }],
    "lt-prefs/trips/quiet": ["prefs", { name: "Quiet week", start: "2026-12-28", end: "2026-12-30", taskIds: ["tmxd76865u27s9e"], createdAt: 1, updatedAt: 1 }],
    "lt-prefs/trips/old": ["prefs", { name: "Old Trip", start: "2026-01-01", end: "2026-01-08", taskIds: ["s4-28"], createdAt: 1, updatedAt: 1 }],
    "lt-prefs/tiered-tasks-showdone": ["prefs", { v: "0" }],
  };
  for (const [p, [ds, d]] of Object.entries(rows)) state.docs[p] = { ds, d, t: 1000 };
  for (const ds of ["tasks", "prefs", "epa", "orlog", "orlogmedia", "finance", "research"]) {
    state.revs[ds] = { rev: 1, epoch: "browser-test" };
  }
}
function snapshot() {
  const data = {};
  for (const [p, row] of Object.entries(state.docs)) {
    const block = data[row.ds] || (data[row.ds] = { docs: [], full: true });
    block.docs.push([p, row.d, row.t]);
  }
  for (const ds of Object.keys(state.revs)) data[ds] = data[ds] || { docs: [], full: true };
  return { ok: true, data, revs: JSON.parse(JSON.stringify(state.revs)) };
}
function apply(changes) {
  for (const c of changes || []) {
    const rev = state.revs[c.ds] || { rev: 0, epoch: "browser-test" };
    state.revs[c.ds] = { rev: rev.rev + 1, epoch: rev.epoch };
    state.docs[c.p] = { ds: c.ds, d: c.d, t: c.t };
    state.changes.push(c);
  }
}
seed();
const originalTasks = JSON.parse(JSON.stringify({
  "s4-28": state.docs["data/users/patrick/s4-28"].d,
  "tmxd76865u27s9e": state.docs["data/users/patrick/tmxd76865u27s9e"].d,
  "other": state.docs["data/users/patrick/other"].d,
}));

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webmanifest": "application/manifest+json", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end("missing"); return;
  }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const base = "http://127.0.0.1:" + port + "/";

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const problems = [];
page.on("pageerror", (err) => problems.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() !== "error") return;
  const text = msg.text();
  if (/favicon|fonts\.google|fonts\.gstatic|net::ERR|Failed to load resource/i.test(text)) return;
  problems.push(text);
});
await page.addInitScript(() => {
  // Pin the calendar day so the Punta Cana section stays visible after that trip ends.
  const fixed = new Date(2026, 11, 16, 15, 0, 0).getTime();
  const RealDate = Date;
  function FakeDate(...args) {
    if (!new.target) return RealDate();
    if (args.length === 0) return new RealDate(fixed);
    return new RealDate(...args);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = () => fixed;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  window.Date = FakeDate;
});
await page.route("**/*script.google.com/**", async (route) => {
  const req = route.request();
  let body = {};
  try { body = JSON.parse(req.postData() || "{}"); } catch (e) { body = {}; }
  apply(body.changes);
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot()) });
});

function fail(msg) {
  throw new Error(msg);
}
async function waitUntil(fn, ms = 5000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
async function shot(name) {
  await page.screenshot({ path: path.join(shots, name), fullPage: true });
}

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator('input[name="k"]').waitFor({ timeout: 15000 });
  await page.locator('input[name="k"]').fill("browser-test-key");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.getByRole("button", { name: "Connect" }).click(),
  ]);
  await page.locator("#trip-h-punta").waitFor({ timeout: 15000 });

  const heading = (await page.locator("#trip-h-punta").textContent()) || "";
  if (heading !== "Before Punta Cana (Dec 25 to Jan 1)") fail("heading was " + JSON.stringify(heading));
  if (await page.getByRole("heading", { name: /Before Old Trip/ }).count()) fail("ended trip is still showing");

  const ids = await page.locator(".wrap section.section").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-labelledby")));
  const urgentAt = ids.indexOf("urgent-h");
  const tripAt = ids.indexOf("trip-h-punta");
  const tierAt = ids.indexOf("tier-h-1");
  if (!(urgentAt >= 0 && tripAt === urgentAt + 1 && tierAt > tripAt)) fail("section order " + ids.join(", "));

  const punta = page.locator("section.trip", { has: page.locator("#trip-h-punta") });
  if (!(await punta.getByText("Pack the checklist").count())) fail("open trip task missing from the section");
  if (await punta.getByText("Read the brief").count()) fail("done task is showing in the trip section while Show completed is off");
  if (!(await punta.getByText("not-on-board").count())) fail("missing task id was dropped from the section");
  const quiet = page.locator("section.trip", { has: page.locator("#trip-h-quiet") });
  if (!(await quiet.getByRole("heading", { name: "Before Quiet week (Dec 28 to Dec 30)" }).count())) fail("trip heading hidden when every task is done");
  if (await quiet.getByText("Read the brief").count()) fail("done task is showing in an all-done trip section");
  if (!(await quiet.getByText("All done here. 1 completed task is hidden.").count())) fail("all-done line missing");
  if (state.docs["lt-prefs/trips/quiet"].d.taskIds.join(",") !== "tmxd76865u27s9e") fail("hiding a done task removed it from the trip");
  if (await page.locator("#tier-2").getByText("Read the brief").count()) fail("done task is showing in its tier while Show completed is off");
  if (!(await page.locator("#tier-1").getByText("Pack the checklist").count())) fail("trip task is missing from its tier");
  if (!(await page.locator("#tier-4").getByText("Unrelated errand").count())) fail("unrelated task missing");

  await shot("desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#trip-h-punta").scrollIntoViewIfNeeded();
  const overflow = await page.locator("section.trip").first().evaluate((el) => el.scrollWidth > el.clientWidth + 4);
  if (overflow) fail("trip section overflows on a phone width");
  await shot("mobile.png");
  await page.setViewportSize({ width: 1280, height: 900 });

  await punta.getByRole("checkbox", { name: "Mark done: Pack the checklist" }).click();
  if (!(await waitUntil(() => state.changes.some((c) => c.p === "data/users/patrick/s4-28" && c.d && c.d.done === true)))) {
    fail("marking done did not save the task");
  }
  if (await punta.getByText("Pack the checklist").count()) fail("completed task is still listed in the trip section while Show completed is off");
  if (await page.locator("#tier-1").getByText("Pack the checklist").count()) fail("completed task still listed in the tier while Show completed is off");
  const doneChange = state.changes.find((c) => c.p === "data/users/patrick/s4-28" && c.d && c.d.done === true);
  if (!doneChange) fail("marking done did not save the task");
  for (const field of ["title", "tier", "due", "notes", "details"]) {
    if (doneChange.d[field] !== originalTasks["s4-28"][field]) fail("done save changed " + field);
  }
  if (state.docs["lt-prefs/trips/punta"].d.taskIds.join(",") !== "s4-28,tmxd76865u27s9e,not-on-board") fail("marking done changed the trip id list");

  await page.getByText("Show completed").click();
  if (!(await page.locator("#tier-1").getByText("Pack the checklist").count())) fail("done task did not return to its tier when Show completed is on");
  if (!(await page.locator("#tier-2").getByText("Read the brief").count())) fail("already-done trip task missing from its tier when Show completed is on");
  if (!(await punta.getByText("Pack the checklist").count())) fail("done task stayed hidden in the trip section after Show completed was turned on");
  if (!(await punta.getByText("Read the brief").count())) fail("done trip task stayed hidden after Show completed was turned on");
  if (!(await quiet.getByText("Read the brief").count())) fail("all-done trip did not list its task after Show completed was turned on");
  if (state.docs["lt-prefs/trips/punta"].d.taskIds.join(",") !== "s4-28,tmxd76865u27s9e,not-on-board") fail("showing completed tasks changed the trip id list");

  await page.getByRole("button", { name: "Add trip" }).click();
  await page.locator("#trip-name").fill("Montreal");
  await page.locator("#trip-start").fill("2026-12-20");
  await page.locator("#trip-end").fill("2026-12-22");
  await page.locator('form.dialog button[type="submit"]').click();
  await page.locator("#trip-h-punta").waitFor();
  const montrealHeading = page.getByRole("heading", { name: "Before Montreal (Dec 20 to Dec 22)" });
  await montrealHeading.waitFor({ timeout: 5000 });
  if (!(await waitUntil(() => Object.values(state.docs).some((row) => row.d && row.d.name === "Montreal")))) {
    fail("creating a trip did not write a trip document");
  }
  const ids2 = await page.locator(".wrap section.section").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-labelledby")));
  if (ids2.indexOf("trip-h-punta") < ids2.findIndex((id) => (id || "").startsWith("trip-h-") && id !== "trip-h-punta")) {
    /* Montreal starts earlier, so it should be the first trip section. */
  }
  const montrealId = ids2.find((id) => id && id.startsWith("trip-h-") && id !== "trip-h-punta");
  if (!montrealId) fail("new trip section missing");
  if (ids2.indexOf(montrealId) > ids2.indexOf("trip-h-punta")) fail("trips are not ordered by start date: " + ids2.join(", "));
  if (ids2.indexOf("urgent-h") !== ids2.indexOf(montrealId) - 1 && ids2[ids2.indexOf("urgent-h") + 1] !== montrealId) {
    fail("new trip is not directly under the urgent section: " + ids2.join(", "));
  }

  const tripDoc = Object.entries(state.docs).find(([, row]) => row.d && row.d.name === "Montreal");
  if (!tripDoc) fail("creating a trip did not write a trip document");
  if (tripDoc[1].ds !== "prefs" || !tripDoc[0].startsWith("lt-prefs/trips/")) fail("new trip was not stored as a prefs trip document");
  const taskWrites = state.changes.filter((c) => c.ds === "tasks" && c.p !== "data/users/patrick/s4-28" && c.p !== "lt-prefs/tiered-tasks-showdone");
  if (taskWrites.some((c) => c.d == null)) fail("creating a trip deleted a task");

  await page.locator("#tier-4").getByRole("button", { name: "Actions for Unrelated errand" }).click();
  await page.getByRole("menuitem", { name: "Add to Montreal" }).click();
  await page.waitForTimeout(400);
  const montreal = page.locator("section.trip", { has: montrealHeading });
  if (!(await montreal.getByText("Unrelated errand").count())) fail("added task did not show in the trip section");
  if (!(await page.locator("#tier-4").getByText("Unrelated errand").count())) fail("adding a task to a trip removed it from its tier");
  if (!(await waitUntil(() => state.docs[tripDoc[0]].d && state.docs[tripDoc[0]].d.taskIds.includes("other")))) {
    fail("trip document did not keep the added task id");
  }
  const montrealBody = state.docs[tripDoc[0]].d;
  if (JSON.stringify(state.docs["data/users/patrick/other"].d) !== JSON.stringify(originalTasks.other)) fail("adding a task to a trip rewrote the task");

  page.once("dialog", (dialog) => dialog.accept());
  await montreal.getByRole("button", { name: "End trip" }).click();
  await page.getByRole("heading", { name: "Before Montreal (Dec 20 to Dec 22)" }).waitFor({ state: "detached", timeout: 5000 });
  if (!(await page.locator("#tier-4").getByText("Unrelated errand").count())) fail("ending a trip removed a task from its tier");
  if (!(await waitUntil(() => state.docs[tripDoc[0]].d == null))) fail("ending a trip did not clear only the trip document");

  page.once("dialog", (dialog) => dialog.accept());
  await quiet.getByRole("button", { name: "End trip" }).click();
  await page.locator("#trip-h-quiet").waitFor({ state: "detached", timeout: 5000 });
  if (state.docs["data/users/patrick/tmxd76865u27s9e"].d == null) fail("ending an all-done trip deleted its task");

  page.once("dialog", (dialog) => dialog.accept());
  await punta.getByRole("button", { name: "End trip" }).click();
  await page.locator("section.trip").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  if (await page.locator("section.trip").count()) fail("a trip section remained after both trips ended");
  if (!(await waitUntil(() => state.docs["lt-prefs/trips/punta"].d == null))) fail("Punta Cana trip document was not removed");
  const dj = state.docs["data/users/patrick/s4-28"].d;
  const viva = state.docs["data/users/patrick/tmxd76865u27s9e"].d;
  if (!dj || dj.title !== "Pack the checklist" || dj.tier !== 1 || dj.due !== "2026-12-20" || dj.notes !== "Call the venue" || dj.details !== "Contract draft" || dj.done !== true) {
    fail("ending the trip changed the Pack the checklist task: " + JSON.stringify(dj));
  }
  if (!viva || viva.title !== "Read the brief" || viva.tier !== 2 || viva.details !== "Bring the list" || viva.done !== true) {
    fail("ending the trip changed the viva task: " + JSON.stringify(viva));
  }
  if (!(await page.locator("#tier-1").getByText("Pack the checklist").count())) fail("Pack the checklist is not back in its tier");
  if (!(await page.locator("#tier-2").getByText("Read the brief").count())) fail("viva task is not back in its tier");
  const deletedTasks = state.changes.filter((c) => c.ds === "tasks" && c.d == null);
  if (deletedTasks.length) fail("a task document was deleted: " + JSON.stringify(deletedTasks));

  await shot("after-end.png");
  if (problems.length) fail("page errors:\n" + problems.join("\n"));
  if (process.exitCode) {
    console.error("browser checks failed");
  } else {
    console.log("browser_trip ok");
  }
} catch (err) {
  await shot("error.png").catch(() => {});
  console.error(err);
  if (problems.length) console.error(problems.join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
