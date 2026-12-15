/* Life Tracker · Research section. Public code only: every project shown comes from the private "research"
 * dataset (Drive, synced with the key). Docs research/snap/meta and research/snap/p-<id> are pushed from the box
 * by research_push.py (source of truth: research/projects.json, kept by the Research bot). Read-only: real to-dos stay in Tasks. */
(function () {
  "use strict";
  if (!window.React || !window.htm) return;
  const { useState, useEffect, useMemo } = React;
  const html = htm.bind(React.createElement);
  const SNAP = "data/users/patrick/research/snap";
  const LS_FILTER = "lt-rs-filter", LS_OPEN = "lt-rs-open";

  const pad = (n) => String(n).padStart(2, "0");
  const isoOf = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => isoOf(new Date());
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d || 1); };
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
  const shortDate = (s) => parse(s).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
  const unclear = (s) => /unclear\s*[—-]\s*check/i.test(s || "");

  const GROUPS = [
    ["active", "Active", "Moving now"],
    ["waiting", "Waiting", "On someone else, or on a decision"],
    ["closed", "Done / paused", "Finished, lapsed or on hold"],
  ];
  const FILTERS = [["all", "All"], ["active", "Active"], ["waiting", "Waiting"], ["closed", "Done / paused"], ["review", "Peer reviews"]];
  const groupOf = (p) => (p.status === "done" || p.status === "paused" ? "closed" : p.status);
  const STATUS_BADGE = { active: ["ok", "Active"], waiting: ["warn", "Waiting"], done: ["", "Done"], paused: ["", "Paused"] };

  function useResearch() {
    const [st, setSt] = useState({ docs: null });
    useEffect(() => {
      let alive = true, off = null;
      window.claude.use("db").then((db) => {
        if (!alive) return;
        off = db.collection(SNAP).onSnapshot((snap) => {
          const o = {}; snap.forEach((doc) => { o[doc.id] = doc.data(); });
          setSt({ docs: o });
        });
      });
      return () => { alive = false; if (off) off(); };
    }, []);
    return st;
  }

  function nextDeadline(p, now) {
    let best = null;
    (p.dates || []).forEach((d) => { if (d.iso && d.iso >= now && (!best || d.iso < best.iso)) best = d; });
    return best;
  }
  function dueChip(d, now) {
    if (!d || !d.iso) return null;
    const n = daysBetween(now, d.iso);
    const tone = n <= 7 ? "bad" : n <= 30 ? "warn" : "acc";
    const txt = n < 0 ? Math.abs(n) + "d ago" : n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days";
    return html`<span className=${"fin-badge " + tone}>${txt}</span>`;
  }

  function Card({ p, now, open, toggle }) {
    const [tone, label] = STATUS_BADGE[p.status] || ["", p.status];
    const nd = nextDeadline(p, now);
    const stale = p.updated && daysBetween(p.updated, now) > 21;
    const flag = unclear(p.stage) || unclear(p.waitingOn) || (p.next || []).some(unclear);
    return html`<article className=${"fin-card rs-card rs-" + p.status}>
      <button className="rs-head" onClick=${toggle} aria-expanded=${open}>
        <div className="rs-title">
          <p className="fin-lbl">${p.kind}${p.manuscriptId && p.manuscriptId.length > 20 ? " · ID " + p.manuscriptId.slice(0, 8) + "…" : ""}</p>
          <h3>${p.name}</h3>
        </div>
        <div className="rs-badges">
          <span className=${"fin-badge " + tone}>${label}</span>
          ${flag ? html`<span className="fin-badge warn" title="Something here is marked unclear — check">check</span>` : null}
        </div>
      </button>
      <div className="rs-stage"><span className="rs-k">Stage</span><span className=${unclear(p.stage) ? "rs-unclear" : ""}>${p.stage}</span></div>
      ${(p.next || []).length ? html`<div className="rs-next"><span className="rs-k">Next</span><ul>${p.next.map((n, i) => html`<li key=${i} className=${unclear(n) ? "rs-unclear" : ""}>${n}</li>`)}</ul></div>` : null}
      ${p.waitingOn ? html`<div className="rs-wait"><span className="rs-k">Waiting on</span><span className=${unclear(p.waitingOn) ? "rs-unclear" : ""}>${p.waitingOn}</span></div>` : null}
      ${nd ? html`<div className="rs-due"><span className="rs-k">Next date</span><span><b>${nd.label}:</b> ${nd.value} ${dueChip(nd, now)}</span></div>` : null}
      ${open ? html`<div className="rs-more">
        ${p.role ? html`<div className="rs-row"><span className="rs-k">Role</span><span>${p.role}</span></div>` : null}
        ${p.people ? html`<div className="rs-row"><span className="rs-k">People</span><span>${p.people}</span></div>` : null}
        ${p.manuscriptId ? html`<div className="rs-row"><span className="rs-k">Manuscript ID</span><span className="fin-num rs-id">${p.manuscriptId}</span></div>` : null}
        ${(p.dates || []).length ? html`<div className="rs-row"><span className="rs-k">Dates</span><dl className="rs-dates">${p.dates.map((d, i) => html`<div key=${i}><dt>${d.label}${d.deadline ? html`<span className="fin-badge bad">deadline</span>` : null}</dt><dd>${d.value} ${d.iso && d.iso >= now ? dueChip(d, now) : null}${d.source ? html`<small>${d.source}</small>` : null}</dd></div>`)}</dl></div>` : null}
        ${p.notes ? html`<div className="rs-row"><span className="rs-k">Notes</span><span>${p.notes}</span></div>` : null}
      </div>` : null}
      ${(p.links || []).length ? html`<div className="rs-links">${p.links.map((l, i) => html`<a key=${i} className="rs-link" href=${l.url} target="_blank" rel="noopener noreferrer">${l.label} ↗</a>`)}</div>` : null}
      <div className="rs-foot"><span className=${stale ? "fin-warn" : ""}>Updated ${p.updated ? shortDate(p.updated) : "—"}${stale ? " · may be out of date" : ""}</span>
        <button className="btn quiet sm" onClick=${toggle}>${open ? "Less" : "Details"}</button></div>
    </article>`;
  }

  function ResearchSection() {
    const st = useResearch();
    const [now, setNow] = useState(today());
    useEffect(() => { const t = setInterval(() => setNow(today()), 60000); return () => clearInterval(t); }, []);
    const [filter, setFilter] = useState(() => { try { return localStorage.getItem(LS_FILTER) || "all"; } catch (e) { return "all"; } });
    const [openIds, setOpenIds] = useState(() => { try { return JSON.parse(localStorage.getItem(LS_OPEN) || "{}"); } catch (e) { return {}; } });
    const [showClosed, setShowClosed] = useState(false);
    const setF = (f) => { setFilter(f); try { localStorage.setItem(LS_FILTER, f); } catch (e) {} };
    const toggle = (id) => { const o = Object.assign({}, openIds, { [id]: !openIds[id] }); setOpenIds(o); try { localStorage.setItem(LS_OPEN, JSON.stringify(o)); } catch (e) {} };

    const M = useMemo(() => {
      if (!st.docs || !st.docs.meta) return null;
      const meta = st.docs.meta;
      const list = Object.keys(st.docs).filter((k) => k.indexOf("p-") === 0).map((k) => st.docs[k]).filter((p) => p && p.id);
      list.sort((a, b) => (a.i || 0) - (b.i || 0));
      const upcoming = [];
      list.forEach((p) => (p.dates || []).forEach((d) => { if (d.iso && d.iso >= now && groupOf(p) !== "closed") upcoming.push({ p, d }); }));
      upcoming.sort((a, b) => a.d.iso.localeCompare(b.d.iso));
      return { meta, list, upcoming };
    }, [st.docs, now]);

    const head = html`<header className="top"><div className="top-text"><p className="eyebrow">Research · read-only overview</p><h1>Research</h1>
      <p className="sub">${M ? "Kept up to date by your Research bot · refreshed " + new Date(M.meta.generatedAt).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Waiting for data…"}</p></div></header>`;
    if (!M) return html`<div className="fin rs"><div className="wrap">${head}<div className="fin-card fin-empty"><span className="fin-ico">🔬</span><b>Waiting for your research projects</b>
      <span>They sync privately from your Google Drive with your Life Tracker key.</span></div></div></div>`;

    const counts = { active: 0, waiting: 0, closed: 0, review: 0 };
    M.list.forEach((p) => { counts[groupOf(p)]++; if (p.kind === "Peer review" && groupOf(p) !== "closed") counts.review++; });
    const match = (p) => filter === "all" || (filter === "review" ? p.kind === "Peer review" : groupOf(p) === filter);
    const shown = M.list.filter(match);

    return html`<div className="fin rs"><div className="wrap">${head}
      <div className="fin-grid four">
        <div className="fin-card fin-tile"><p className="fin-lbl">Active</p><div className="fin-mid">${counts.active}</div></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Waiting</p><div className="fin-mid">${counts.waiting}</div></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Open reviews</p><div className="fin-mid">${counts.review}</div></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Done / paused</p><div className="fin-mid">${counts.closed}</div></div>
      </div>
      ${M.upcoming.length ? html`<section className="fin-card"><h3>Coming up</h3><div className="fin-list">${M.upcoming.slice(0, 5).map((u, i) => html`<div key=${i} className="fin-up">
          <div className="fin-date"><b>${u.d.iso.slice(8, 10)}</b><small>${parse(u.d.iso).toLocaleDateString("en-CA", { month: "short" })}</small></div>
          <div style=${{ minWidth: 0 }}><div style=${{ fontWeight: 500, fontSize: 14.5 }}>${u.d.label}</div><div className="fin-mut" style=${{ fontSize: 12.5 }}>${u.p.name} · “${u.d.value}”</div></div>
          ${dueChip(u.d, now)}</div>`)}</div></section>` : null}
      <div className="fin-seg" role="group" aria-label="Show">${FILTERS.map(([k, l]) => html`<button key=${k} aria-pressed=${filter === k} onClick=${() => setF(k)}>${l}</button>`)}</div>
      ${GROUPS.map(([g, title, cap]) => {
        const items = shown.filter((p) => groupOf(p) === g);
        if (!items.length) return null;
        const collapsed = g === "closed" && filter === "all" && !showClosed;
        return html`<section key=${g} className="rs-group">
          <div className="rs-gh"><h2>${title} <span className="rs-count">${items.length}</span></h2><span className="fin-cap">${cap}</span>
            ${g === "closed" && filter === "all" ? html`<button className="btn quiet sm" onClick=${() => setShowClosed(!showClosed)}>${showClosed ? "Hide" : "Show"}</button>` : null}</div>
          ${collapsed ? null : html`<div className="rs-cards">${items.map((p) => html`<${Card} key=${p.id} p=${p} now=${now} open=${!!openIds[p.id]} toggle=${() => toggle(p.id)} />`)}</div>`}
        </section>`;
      })}
      ${!shown.length ? html`<div className="fin-empty"><span className="fin-ico">🔬</span><span>Nothing here.</span></div>` : null}
      <footer><span>Read-only overview · to-dos with checkmarks live in Tasks · source: your Research bot</span></footer>
    </div></div>`;
  }

  window.ResearchSection = ResearchSection;
})();
