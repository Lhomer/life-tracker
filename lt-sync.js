/* Life Tracker sync layer (v1.3.0: trip lists sync as their own documents in the prefs dataset,
 * at lt-prefs/trips/<id>. They are not a new dataset, so the Apps Script does not need a redeploy.
 * Task documents are unchanged.
 * Stands in for the Claude artifact storage the app was written for (window.claude.use("db"/"user"/"downloads")).
 * Local-first: every document lives in IndexedDB on this device and the app
 * reads/writes it instantly; changes sync to Patrick's private Google Drive (Apps Script backend) on load, focus,
 * reconnect, every change and every 45 s while open. Conflicts merge per document: the newest edit of each task /
 * observation / case wins, so edits to different records on phone and laptop never overwrite each other.
 * No data and no key are stored in this file; the key is entered once per device and kept in this browser. */
(function () {
  "use strict";
  var API = "https://script.google.com/macros/s/AKfycbziB8HAD5Yolsb8i4YXX-NjO8bIrNcAXqySAwY_3rVNtDi-8bYVW2foQWVpPkCrZ0tm/exec?lt=1";
  var UID = "patrick";
  var KEY_LS = "lt-sync-key";
  var DB_NAME = "life-tracker-sync";
  var PREF_KEYS = ["tiered-tasks-showdone"]; // device settings that follow Patrick between devices
  var POLL_MS = 45000, DEBOUNCE_MS = 700, TIMEOUT_MS = 90000;

  var docs = new Map();      // path -> { d: data|null, t: updatedAt ms, dirty: bool }
  var revs = {};             // ds -> { rev, epoch }
  var listeners = new Set();
  var confirmed = false;     // at least one successful server round trip this session
  var syncing = false, again = false, debounce = null, retryTimer = null, lastOk = 0, status = "idle", statusDetail = "";
  var idb = null;
  var key = null;
  try { key = localStorage.getItem(KEY_LS); } catch (e) {}

  /* ---------- key from a one-time setup link (#key=...) ---------- */
  try {
    var m = /^#key=([^&]+)/.exec(location.hash || "");
    if (m) {
      key = decodeURIComponent(m[1]);
      localStorage.setItem(KEY_LS, key);
      history.replaceState(null, "", location.pathname + location.search);
    }
  } catch (e) {}

  /* ---------- helpers ---------- */
  var clone = typeof structuredClone === "function" ? function (x) { return x == null ? x : structuredClone(x); } : function (x) { return x == null ? x : JSON.parse(JSON.stringify(x)); };
  var parentOf = function (p) { var i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
  var idOf = function (p) { return p.slice(p.lastIndexOf("/") + 1); };
  function dsOf(p) {
    if (p.indexOf("lt-prefs/") === 0) return "prefs"; // show-completed, and trip documents at lt-prefs/trips/<id>
    var s = p.split("/");
    if (s[3] === "finance") return "finance"; // private finance dataset (snapshot from the bank feed + Patrick's edits)
    if (s[3] === "research") return "research"; // private research dataset (read-only project overview pushed by research_push.py)
    if (s.length <= 4) return "tasks";
    if (s[3] === "epa") return "epa";
    if (/^orlog/.test(s[3])) return s[4] === "chunks" ? "orlogmedia" : "orlog";
    return "prefs";
  }
  function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }

  /* ---------- IndexedDB ---------- */
  function openIdb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(err("unavailable", "no indexedDB"));
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { var db = r.result; db.createObjectStore("docs"); db.createObjectStore("meta"); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbLoad() {
    return new Promise(function (res) {
      var tx = idb.transaction(["docs", "meta"], "readonly");
      var cur = tx.objectStore("docs").openCursor();
      cur.onsuccess = function () { var c = cur.result; if (c) { docs.set(c.key, c.value); c.continue(); } };
      var mr = tx.objectStore("meta").get("revs");
      mr.onsuccess = function () { revs = mr.result || {}; };
      tx.oncomplete = function () { res(); };
      tx.onerror = function () { res(); };
    });
  }
  var pendingPuts = new Map(), putTimer = null;
  function persist(paths) {
    if (!idb) return Promise.resolve();
    paths.forEach(function (p) { pendingPuts.set(p, docs.get(p)); });
    return new Promise(function (res) {
      var tx = idb.transaction(["docs", "meta"], "readwrite"), st = tx.objectStore("docs");
      pendingPuts.forEach(function (v, p) { if (v) st.put(v, p); else st.delete(p); });
      pendingPuts.clear();
      tx.objectStore("meta").put(revs, "revs");
      tx.oncomplete = function () { res(); };
      tx.onerror = tx.onabort = function () { res(); };
    });
  }

  /* ---------- Firestore-like API used by the app ---------- */
  function docSnap(path) {
    var r = docs.get(path), exists = !!(r && r.d != null);
    return { id: idOf(path), exists: exists, data: function () { return exists ? clone(r.d) : undefined; }, metadata: { fromCache: !confirmed } };
  }
  function colSnap(path) {
    var out = [];
    docs.forEach(function (r, p) { if (r.d != null && parentOf(p) === path) out.push(docSnap(p)); });
    return { docs: out, size: out.length, empty: !out.length, forEach: function (f) { out.forEach(f); }, metadata: { fromCache: !confirmed } };
  }
  function emit(l) { try { l.cb(l.kind === "col" ? colSnap(l.path) : docSnap(l.path)); } catch (e) { console.error(e); } }
  var queued = new Set(), flushQueued = false;
  function notify(paths, all) {
    listeners.forEach(function (l) {
      if (all || paths.some(function (p) { return l.kind === "col" ? parentOf(p) === l.path : p === l.path; })) queued.add(l);
    });
    if (!flushQueued && queued.size) {
      flushQueued = true;
      setTimeout(function () { flushQueued = false; var q = Array.from(queued); queued.clear(); q.forEach(function (l) { if (listeners.has(l)) emit(l); }); }, 0);
    }
  }
  function listen(kind, path, cb, onErr) {
    var l = { kind: kind, path: path, cb: cb, err: onErr };
    listeners.add(l);
    setTimeout(function () { if (listeners.has(l)) emit(l); }, 0);
    return function () { listeners.delete(l); };
  }
  function write(path, data) {
    var r = docs.get(path) || {};
    var t = Math.max(Date.now(), (r.t || 0) + 1);
    var val = data == null ? null : clone(data);
    docs.set(path, { d: val, t: t, dirty: true });
    notify([path]);
    scheduleSync();
    return persist([path]);
  }
  function DocRef(path) {
    return {
      id: idOf(path), path: path,
      set: function (data) { return write(path, data); },
      update: function (patch) { var cur = docs.get(path); return write(path, Object.assign({}, cur && cur.d, patch)); },
      delete: function () { return write(path, null); },
      get: function () { return Promise.resolve(docSnap(path)); },
      onSnapshot: function (cb, onErr) { return listen("doc", path, cb, onErr); },
    };
  }
  function ColRef(path) {
    return {
      id: idOf(path), path: path,
      doc: function (id) { return DocRef(path + "/" + (id || ("d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)))); },
      get: function () { return Promise.resolve(colSnap(path)); },
      onSnapshot: function (cb, onErr) { return listen("col", path, cb, onErr); },
    };
  }
  var db = { collection: function (p) { return ColRef(String(p).replace(/\/+$/, "")); }, doc: function (p) { return DocRef(String(p)); } };

  /* ---------- device settings that sync (show completed tasks) ---------- */
  var rawSet = Storage.prototype.setItem;
  function applyPrefsToLocal() {
    PREF_KEYS.forEach(function (k) {
      var r = docs.get("lt-prefs/" + k);
      try { if (r && r.d && typeof r.d.v === "string" && localStorage.getItem(k) !== r.d.v) rawSet.call(localStorage, k, r.d.v); } catch (e) {}
    });
  }
  Storage.prototype.setItem = function (k, v) {
    rawSet.call(this, k, v);
    try {
      if (this === window.localStorage && PREF_KEYS.indexOf(k) >= 0 && ready.done) {
        var r = docs.get("lt-prefs/" + k);
        if (!r || !r.d || r.d.v !== String(v)) write("lt-prefs/" + k, { v: String(v) });
      }
    } catch (e) {}
  };

  /* ---------- network sync ---------- */
  function post(body) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, TIMEOUT_MS);
    return fetch(API, { method: "POST", body: JSON.stringify(body), redirect: "follow", cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw err("unavailable", "HTTP " + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw err(j && j.error === "Unauthorized" ? "unauthorized" : "server", (j && j.error) || "Bad response");
        return j;
      })
      .finally(function () { clearTimeout(to); });
  }
  function applyResponse(res) {
    var changed = [];
    Object.keys(res.data || {}).forEach(function (ds) {
      var block = res.data[ds], seen = new Set();
      (block.docs || []).forEach(function (row) {
        var p = row[0], d = row[1], t = Number(row[2]) || 0;
        seen.add(p);
        var cur = docs.get(p);
        if (cur && cur.dirty && cur.t > t) return; // a newer local edit is still on its way up
        if (cur && !cur.dirty && cur.t === t && JSON.stringify(cur.d) === JSON.stringify(d)) return;
        docs.set(p, { d: d, t: t, dirty: false });
        changed.push(p);
      });
      if (block.full) { // the server copy is complete: drop local docs it doesn't have (unless they are unsent edits)
        docs.forEach(function (r, p) { if (dsOf(p) === ds && !seen.has(p) && !r.dirty) { docs.delete(p); changed.push(p); } });
      }
    });
    Object.keys(res.revs || {}).forEach(function (ds) { revs[ds] = res.revs[ds]; });
    return changed;
  }
  function pendingCount() { var n = 0; docs.forEach(function (r) { if (r.dirty) n++; }); return n; }

  function syncNow() {
    if (!key) { setStatus("nokey"); return Promise.resolve(false); }
    if (syncing) { again = true; return Promise.resolve(false); }
    if (navigator.onLine === false) { setStatus("offline"); return Promise.resolve(false); }
    syncing = true;
    setStatus("syncing");
    var round = function () {
      again = false;
      var changes = [];
      docs.forEach(function (r, p) { if (r.dirty) changes.push({ ds: dsOf(p), p: p, d: r.d, t: r.t }); });
      return post({ op: "sync", key: key, since: revs, changes: changes }).then(function (res) {
        // anything we sent that came back with the same timestamp is now on the server
        var changed = applyResponse(res);
        changes.forEach(function (c) {
          var cur = docs.get(c.p);
          if (cur && cur.dirty && cur.t === c.t) { cur.dirty = false; changed.push(c.p); }
        });
        var firstConfirm = !confirmed;
        confirmed = true;
        lastOk = Date.now();
        return persist(changed).then(function () {
          applyPrefsToLocal();
          if (firstConfirm) notify([], true); else if (changed.length) notify(changed);
          if (again) return round();
        });
      });
    };
    return round().then(function () {
      syncing = false;
      setStatus(pendingCount() ? "pending" : "ok");
      return true;
    }, function (e) {
      syncing = false;
      if (e && e.code === "unauthorized") { setStatus("badkey"); showKeyDialog("That key wasn't accepted. Paste the Life Tracker key again."); }
      else {
        var net = navigator.onLine === false || (e && (e.name === "TypeError" || e.name === "AbortError" || e.code === "unavailable"));
        setStatus(net ? "offline" : "error", e && e.message);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(syncNow, net ? 20000 : 60000); // try again soon; edits stay safe on this device meanwhile
      }
      return false;
    });
  }
  function scheduleSync() {
    clearTimeout(debounce);
    if (status !== "syncing") setStatus("pending");
    debounce = setTimeout(syncNow, DEBOUNCE_MS);
  }

  /* ---------- status pill (top-right of the app header) ---------- */
  var pill = null, pop = null;
  var LABEL = { idle: "Starting…", syncing: "Syncing…", ok: "Synced", pending: "Saving…", offline: "Offline", error: "Sync error", nokey: "Not connected", badkey: "Key needed" };
  function setStatus(s, detail) {
    status = s; statusDetail = detail || "";
    if (!pill) return;
    var n = pendingCount();
    var text = LABEL[s] || s;
    if ((s === "offline" || s === "error") && n) text += " · " + n + " unsynced";
    pill.querySelector(".lt-sync-label").textContent = text;
    pill.setAttribute("data-state", s);
    pill.title = (lastOk ? "Last synced " + new Date(lastOk).toLocaleString() : "Not synced yet") + (statusDetail ? " — " + statusDetail : "") + ". Tap to sync now.";
    window.__ltSyncStatus = { status: s, pending: n, lastOk: lastOk, detail: statusDetail };
  }
  function injectStyle() {
    var css = ".lt-sync{margin-left:auto;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--line,#E7DEE2);background:var(--surface,#fff);color:var(--muted,#6F6067);font:500 12px/1 var(--font-body,system-ui,sans-serif);cursor:pointer;white-space:nowrap}" +
      ".lt-sync-dot{width:8px;height:8px;border-radius:50%;background:var(--faint,#9A8A92)}" +
      ".lt-sync[data-state=ok] .lt-sync-dot{background:var(--ok,#1D6B44)}" +
      ".lt-sync[data-state=syncing] .lt-sync-dot,.lt-sync[data-state=pending] .lt-sync-dot{background:var(--accent-text,#7A003C);animation:ltpulse 1s ease-in-out infinite}" +
      ".lt-sync[data-state=offline] .lt-sync-dot{background:var(--warn,#8F5404)}" +
      ".lt-sync[data-state=error] .lt-sync-dot,.lt-sync[data-state=badkey] .lt-sync-dot,.lt-sync[data-state=nokey] .lt-sync-dot{background:var(--danger,#B42318)}" +
      "@keyframes ltpulse{50%{opacity:.35}}" +
      ".lt-pop{position:fixed;z-index:60;top:calc(env(safe-area-inset-top,0px) + 56px);right:max(12px,env(safe-area-inset-right,0px));width:min(300px,calc(100vw - 24px));background:var(--surface,#fff);color:var(--fg,#1F1519);border:1px solid var(--line,#E7DEE2);border-radius:14px;box-shadow:var(--shadow,0 10px 28px rgba(0,0,0,.15));padding:14px;font:14px/1.45 var(--font-body,system-ui,sans-serif)}" +
      ".lt-pop p{margin:0 0 10px}.lt-pop .lt-row{display:flex;gap:8px;flex-wrap:wrap}" +
      ".lt-btn{height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--line-strong,#D6C9CF);background:var(--surface,#fff);color:inherit;font:600 14px var(--font-body,system-ui,sans-serif);cursor:pointer}" +
      ".lt-btn.primary{background:var(--accent,#7A003C);border-color:var(--accent,#7A003C);color:var(--accent-ink,#fff)}" +
      ".lt-key-scrim{position:fixed;inset:0;z-index:70;background:var(--scrim,rgba(31,21,25,.42));display:grid;place-items:center;padding:16px}" +
      ".lt-key{width:min(420px,100%);background:var(--surface,#fff);color:var(--fg,#1F1519);border-radius:16px;padding:20px;box-shadow:var(--shadow,0 10px 28px rgba(0,0,0,.2));font:15px/1.5 var(--font-body,system-ui,sans-serif)}" +
      ".lt-key h2{margin:0 0 6px;font:700 20px var(--font-display,system-ui,sans-serif)}.lt-key p{margin:0 0 12px;color:var(--muted,#6F6067)}" +
      ".lt-key input{width:100%;box-sizing:border-box;height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line-strong,#D6C9CF);background:var(--bg,#F8F5F6);color:inherit;font:15px var(--font-mono,monospace);margin-bottom:12px}" +
      ".lt-key .lt-err{color:var(--danger,#B42318);min-height:1.2em;margin:0 0 10px;font-size:13.5px}";
    var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  }
  function mountPill() {
    var host = document.querySelector(".apphead-inner");
    if (!host) return;
    if (pill && pill.parentNode === host) return;
    if (!pill) {
      pill = document.createElement("button");
      pill.type = "button"; pill.className = "lt-sync";
      pill.innerHTML = '<span class="lt-sync-dot" aria-hidden="true"></span><span class="lt-sync-label"></span>';
      pill.setAttribute("aria-label", "Sync status");
      pill.addEventListener("click", togglePop);
    }
    host.appendChild(pill);
    setStatus(status, statusDetail);
  }
  function togglePop() {
    if (pop) { pop.remove(); pop = null; return; }
    pop = document.createElement("div"); pop.className = "lt-pop"; pop.setAttribute("role", "dialog");
    var n = pendingCount();
    pop.innerHTML = "<p><b>" + (LABEL[status] || status) + "</b><br>" + (lastOk ? "Last synced " + new Date(lastOk).toLocaleString() : "Not synced yet this session") +
      (n ? "<br>" + n + " change" + (n === 1 ? "" : "s") + " waiting to upload" : "") + (statusDetail ? "<br><small>" + statusDetail.replace(/</g, "&lt;") + "</small>" : "") +
      "<br><small>Saved on this device and in your Google Drive (Life Tracker Data).</small></p>" +
      '<div class="lt-row"><button class="lt-btn primary" data-a="sync">Sync now</button><button class="lt-btn" data-a="key">Change key</button><button class="lt-btn" data-a="close">Close</button></div>';
    pop.addEventListener("click", function (e) {
      var a = e.target && e.target.getAttribute("data-a");
      if (a === "sync") { syncNow(); togglePop(); }
      if (a === "key") { togglePop(); showKeyDialog(); }
      if (a === "close") togglePop();
    });
    document.body.appendChild(pop);
  }

  /* ---------- one-time key dialog ---------- */
  var keyDlg = null;
  function showKeyDialog(msg) {
    if (keyDlg) { if (msg) keyDlg.querySelector(".lt-err").textContent = msg; return; }
    keyDlg = document.createElement("div"); keyDlg.className = "lt-key-scrim";
    keyDlg.innerHTML = '<form class="lt-key" autocomplete="off"><h2>Connect Life Tracker</h2>' +
      "<p>Paste your Life Tracker key once. It stays on this device and links the app to your Google Drive copy of your tasks, EPAs, OR Log, finances and research.</p>" +
      '<input type="password" name="k" placeholder="Life Tracker key" aria-label="Life Tracker key" required>' +
      '<p class="lt-err" role="alert"></p><div class="lt-row"><button class="lt-btn primary" type="submit">Connect</button>' +
      (key ? '<button class="lt-btn" type="button" data-a="cancel">Cancel</button>' : "") + "</div></form>";
    var form = keyDlg.querySelector("form"), errEl = keyDlg.querySelector(".lt-err");
    if (msg) errEl.textContent = msg;
    keyDlg.addEventListener("click", function (e) { if (e.target && e.target.getAttribute("data-a") === "cancel") { keyDlg.remove(); keyDlg = null; } });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var k = form.k.value.trim(); if (!k) return;
      var btn = form.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Connecting…"; errEl.textContent = "";
      post({ op: "sync", key: k, since: {}, changes: [] }).then(function (res) {
        var first = !key;
        key = k; try { rawSet.call(localStorage, KEY_LS, k); } catch (x) {}
        revs = {};
        var changed = applyResponse(res);
        return persist(changed).then(function () {
          applyPrefsToLocal();
          keyDlg.remove(); keyDlg = null;
          if (first) location.reload(); else syncNow();
        });
      }).catch(function (x) {
        btn.disabled = false; btn.textContent = "Connect";
        errEl.textContent = x && x.code === "unauthorized" ? "That key wasn't accepted. Check it and try again." : "Couldn't reach Google Drive (" + ((x && x.message) || "network error") + "). Check your connection.";
      });
    });
    (document.body || document.documentElement).appendChild(keyDlg);
    setTimeout(function () { try { form.k.focus(); } catch (e) {} }, 50);
  }

  /* ---------- downloads (exports) ---------- */
  var downloads = {
    save: function (o) {
      var name = (o && o.filename) || "life-tracker-export.txt", data = o && o.data;
      var type = /\.json$/i.test(name) ? "application/json" : /\.csv$/i.test(name) ? "text/csv" : /\.xlsx$/i.test(name) ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/plain";
      var blob = data instanceof Blob ? data : new Blob([data], { type: type });
      var url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      return Promise.resolve();
    },
  };

  /* ---------- boot ---------- */
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });
  ready.done = false;
  openIdb().then(function (d) { idb = d; return idbLoad(); }).catch(function (e) { console.warn("IndexedDB unavailable; using memory only", e); })
    .then(function () {
      applyPrefsToLocal();
      ready.done = true;
      readyResolve();
      if (!key) { setStatus("nokey"); showKeyDialog(); } else syncNow();
    });

  window.claude = {
    use: function (what) {
      if (what === "db") return ready.then(function () { return db; });
      if (what === "user") return ready.then(function () { return { id: function () { return Promise.resolve(UID); } }; });
      if (what === "downloads") return Promise.resolve(downloads);
      return Promise.resolve(null);
    },
  };
  window.ltSync = { syncNow: syncNow, status: function () { return window.__ltSyncStatus; }, pending: pendingCount, showKeyDialog: showKeyDialog, _docs: docs };

  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") syncNow(); });
  window.addEventListener("focus", function () { if (Date.now() - lastOk > 5000) syncNow(); });
  window.addEventListener("online", function () { syncNow(); });
  window.addEventListener("offline", function () { setStatus("offline"); });
  setInterval(function () { if (document.visibilityState === "visible" && !syncing) syncNow(); }, POLL_MS);

  function whenDom(f) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", f); else f(); }
  whenDom(function () {
    injectStyle();
    new MutationObserver(function () { mountPill(); }).observe(document.body, { childList: true, subtree: true });
    mountPill();
    if (!key && ready.done) showKeyDialog();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("./sw.js").catch(function (e) { console.warn("SW registration failed", e); }); });
  }
})();
