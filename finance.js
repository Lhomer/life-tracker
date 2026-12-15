/* Life Tracker · Finance section. Public code only: every number shown comes from the private "finance"
 * dataset (Drive, synced with the key). Snapshot docs (finance/snap/*) are pushed from the box by finance_push.py;
 * Patrick's own edits live in finance/user/*, finance/overrides/<txId>, finance/manual/<id>, finance/goals/<id>. */
(function () {
  "use strict";
  if (!window.React || !window.htm) return;
  const { useState, useEffect, useMemo, useRef } = React;
  const html = htm.bind(React.createElement);
  const FIN = "data/users/patrick/finance/";
  const SUBS = ["snap", "user", "overrides", "manual", "goals"];
  const LS_VIEW = "lt-fin-view", LS_BLUR = "lt-fin-hide";

  /* ---------- dates & numbers ---------- */
  const pad = (n) => String(n).padStart(2, "0");
  const isoOf = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => isoOf(new Date());
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d || 1); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return isoOf(d); };
  const dim = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
  const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return d.getFullYear() + "-" + pad(d.getMonth() + 1); };
  const monthName = (ym, short) => parse(ym + "-01").toLocaleDateString("en-CA", short ? { month: "short" } : { month: "long", year: "numeric" });
  const dayLabel = (s) => parse(s).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });
  const shortDate = (s) => parse(s).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
  const monday = (s) => { const d = parse(s); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return isoOf(d); };
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
  const fmt = (n, dec) => { const v = Number(n) || 0; const d = dec == null ? (Math.abs(v) >= 1000 ? 0 : 2) : dec; return "$" + Math.abs(v).toLocaleString("en-CA", { minimumFractionDigits: d, maximumFractionDigits: d }); };
  const money = (n, dec) => (Number(n) < 0 ? "−" : "") + fmt(n, dec);
  const signed = (n, dec) => (Number(n) >= 0 ? "+" : "−") + fmt(n, dec);
  const pct = (n) => Math.round(n * 100) + "%";
  const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = () => "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* Score out of 10 from spending as a share of target (same rule as the daily/weekly/monthly recaps). */
  function score(spent, target) {
    if (!(target > 0)) return spent > 0 ? 1 : 10;
    const r = spent / target;
    return r <= 0.5 ? 10 : r <= 0.75 ? 9 : r <= 1 ? 8 : r <= 1.25 ? 6 : r <= 1.5 ? 4 : r <= 2 ? 2 : 1;
  }
  const scoreTone = (s) => (s >= 8 ? "ok" : s >= 6 ? "warn" : "bad");
  const toneVar = { ok: "var(--ok)", warn: "var(--warn)", bad: "var(--danger)" };

  /* ---------- icons ---------- */
  const svg = (body, size) => html`<svg width=${size || 16} height=${size || 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">${body}</svg>`;
  const I = {
    plus: () => svg(html`<path d="M12 5v14M5 12h14" />`),
    eye: () => svg(html`<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />`),
    eyeOff: () => svg(html`<path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />`),
    gear: () => svg(html`<path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" />`),
    search: () => svg(html`<circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />`),
  };

  /* ---------- data: live collections from the sync layer ---------- */
  function useFinanceStore() {
    const [db, setDb] = useState(null);
    const [st, setSt] = useState({ snap: {}, user: {}, overrides: {}, manual: {}, goals: {}, seen: 0 });
    useEffect(() => {
      let alive = true; const offs = [];
      window.claude.use("db").then((d) => {
        if (!alive) return;
        setDb(d);
        SUBS.forEach((sub) => {
          offs.push(d.collection(FIN + sub).onSnapshot((snap) => {
            const o = {}; snap.forEach((doc) => { o[doc.id] = doc.data(); });
            setSt((s) => Object.assign({}, s, { [sub]: o, seen: s.seen + 1 }));
          }));
        });
      });
      return () => { alive = false; offs.forEach((f) => f()); };
    }, []);
    const save = (sub, id, data) => db.collection(FIN + sub).doc(id).set(data);
    const remove = (sub, id) => db.collection(FIN + sub).doc(id).delete();
    return Object.assign({}, st, { db, save, remove });
  }

  /* ---------- model: everything the views need, from snapshot + Patrick's edits ---------- */
  function buildModel(st, now) {
    const meta = st.snap.meta;
    if (!meta) return null;
    const ref = meta.ref || {};
    const bud = st.user.budget || {};
    const settings = st.user.settings || {};
    const cats = (ref.cats || []).map((c) => Object.assign({}, c, { budget: bud.cats && bud.cats[c.key] != null ? Number(bud.cats[c.key]) : c.budget }));
    const catBy = {}; cats.forEach((c) => { catBy[c.key] = c; });
    const totalBudget = sum(cats, (c) => c.budget || 0);
    const income = settings.income != null && settings.income !== "" ? Number(settings.income) : ref.income || 0;
    const acctBy = {}; (meta.accounts || []).forEach((a) => { acctBy[a.key] = a; });

    let tx = [];
    Object.keys(st.snap).filter((k) => k.indexOf("tx-") === 0).sort().forEach((k) => { tx = tx.concat((st.snap[k] && st.snap[k].tx) || []); });
    Object.keys(st.manual).forEach((id) => {
      const m = st.manual[id]; if (!m || !m.d) return;
      tx.push({ id: "m-" + id, mid: id, d: m.d, a: -Number(m.amount || 0), acct: "manual", n: m.n || "Manual entry", k: "spend", c: catBy[m.c] ? m.c : "misc", manual: 1, note: m.note || "" });
    });
    tx = tx.map((t) => {
      const o = st.overrides[t.id];
      if (!o) return t;
      const r = Object.assign({}, t, { ov: o });
      if (o.c && catBy[o.c]) { r.k = "spend"; r.c = o.c; }
      else if (o.c === "_fixed") r.k = "fixed";
      else if (o.c === "_xfer") r.k = "xfer";
      if (o.x) r.x = 1;
      if (o.note) r.note = o.note;
      return r;
    });
    tx.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
    const spendTx = tx.filter((t) => t.k === "spend" && !t.x);
    const byDay = {}, byMonthCat = {}, byMonth = {};
    spendTx.forEach((t) => {
      const v = -t.a, m = t.d.slice(0, 7);
      byDay[t.d] = (byDay[t.d] || 0) + v;
      byMonth[m] = (byMonth[m] || 0) + v;
      (byMonthCat[m] = byMonthCat[m] || {})[t.c] = (byMonthCat[m][t.c] || 0) + v;
    });
    const months = Array.from(new Set((meta.months || []).concat(Object.keys(byMonth)).concat([now.slice(0, 7)]))).sort();
    const lastData = tx.reduce((m, t) => (t.acct !== "manual" && t.d > m ? t.d : m), "");
    return { meta, ref, cats, catBy, totalBudget, income, settings, acctBy, tx, spendTx, byDay, byMonthCat, byMonth, months, lastData,
      weekly: totalBudget * 12 / 52, billsPrefs: st.user.bills || {}, goalsDocs: st.goals, now };
  }

  function spentBetween(M, from, to) { let s = 0; Object.keys(M.byDay).forEach((d) => { if (d >= from && d <= to) s += M.byDay[d]; }); return s; }

  function paceFor(M, ym) {
    const now = M.now, days = dim(ym), cur = now.slice(0, 7) === ym, past = ym < now.slice(0, 7);
    const elapsed = cur ? Number(now.slice(8, 10)) : past ? days : 0;
    const spent = M.byMonth[ym] || 0;
    const pace = M.totalBudget * elapsed / days;
    return { days, elapsed, spent, pace, diff: pace - spent, score: score(spent, pace || M.totalBudget), daily: M.totalBudget / days, cur, past,
      left: M.totalBudget - spent, perDayLeft: cur && days - elapsed > 0 ? (M.totalBudget - spent) / (days - elapsed) : null };
  }

  /* Bills: next expected charge from the last one seen */
  function nextDate(b, now) {
    if (!b.last) return null;
    const every = b.every || 1;
    const l = parse(b.last); let k = 0, d = l;
    while (isoOf(d) <= now && k < 120) { k += every; d = new Date(l.getFullYear(), l.getMonth() + k, Math.min(l.getDate(), dim(isoOf(new Date(l.getFullYear(), l.getMonth() + k, 1)).slice(0, 7)))); }
    return isoOf(d);
  }
  function upcoming(M, horizon) {
    const now = M.now, end = addDays(now, horizon), out = [];
    (M.meta.bills || []).forEach((b) => {
      if (M.billsPrefs.cancelled && M.billsPrefs.cancelled[b.id]) return;
      const n = nextDate(b, now); if (n && n <= end) out.push({ d: n, name: b.name, amount: b.amount, kind: b.kind, cancel: b.cancel });
    });
    (M.meta.accounts || []).forEach((a) => { if (a.nextDue && a.nextDue >= now && a.nextDue <= end) out.push({ d: a.nextDue, name: a.label + " payment", amount: a.minPay, kind: "debt" }); });
    return out.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  function balances(M) {
    const A = M.meta.accounts || [], s = M.settings;
    const pick = (t) => A.filter((a) => a.type === t);
    const cash = sum(pick("cash"), (a) => a.balance || 0);
    const cards = sum(pick("card"), (a) => a.balance || 0);
    const invest = sum(pick("invest"), (a) => a.balance || 0);
    const loc = sum(pick("loan"), (a) => a.balance || 0);
    const mtg = pick("mortgage")[0];
    const mpay = mtg && mtg.minPay ? mtg.minPay : 0;
    const share = s.mortgageShare != null && s.mortgageShare !== "" ? Number(s.mortgageShare) / 100 : (mpay && M.ref.mortgage ? M.ref.mortgage.share / mpay : 0.5);
    const mtgShare = mtg ? (mtg.balance || 0) * share : 0;
    const home = Number(s.homeValue || 0) * share;
    const owed = cards + loc + mtgShare;
    const net = cash + invest - cards - loc + (home ? home - mtgShare : 0);
    return { cash, cards, invest, loc, mtg, share, mtgShare, home, owed, net };
  }

  /* Student line payoff: interest accrues monthly; pay P/month through training, S/month after, optional lump sum now. */
  function payoff(bal, rate, P, trainingEnd, S, lump, startYm) {
    const r = rate / 100 / 12; let b = Math.max(0, bal - (lump || 0)), ym = startYm, interest = 0, n = 0;
    while (b > 0.005 && n < 720) {
      const i = b * r; interest += i; b += i;
      const pay = ym <= trainingEnd ? P : S;
      b -= Math.min(b, pay); n++; ym = addMonths(ym, 1);
    }
    return { months: n, done: b <= 0.005 ? addMonths(ym, -1) : null, interest };
  }

  /* NSLSC student loan: reference numbers (from Patrick's NSLSC page) + payment history, both from the private snapshot.
     Balance after the as-of date = as-of balance − payment × NSLSC debits posted after the last payment.
     If fewer debits show up than scheduled due dates have passed (e.g. the CIBC connection is down), the scheduled count is used and labelled estimated. */
  function addMonthsDate(iso, n) {
    const [y, m, d] = iso.split("-").map(Number), t = new Date(y, m - 1 + n, 1), ym = isoOf(t).slice(0, 7);
    return ym + "-" + pad(Math.min(d, dim(ym)));
  }
  function studentLoan(M) {
    const L = M.ref.studentLoan;
    if (!L || !(L.payment > 0)) return null;
    const now = M.now, pay = Number(L.payment), last = L.lastPayment || L.asOf;
    const seen = {};
    (M.meta.studentLoanPayments || []).forEach((p) => { seen[p.id || p.d] = { id: p.id, d: p.d, a: Math.abs(Number(p.a) || pay) }; });
    M.tx.forEach((t) => { if (t.a < 0 && /PREAUTHORIZED DEBIT NSLSC/i.test(t.raw || "") && !seen[t.id]) seen[t.id] = { id: t.id, d: t.d, a: -t.a }; });
    const history = Object.values(seen).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
    const posted = history.filter((p) => p.d > last && p.d <= now);
    const sched = [];
    for (let k = 0; k < 600; k++) { const d = addMonthsDate(L.nextDue, k); if (d > now) break; if (d > last) sched.push(d); }
    const acct = M.acctBy[L.acct];
    const cibcStale = !!(acct && acct.stale) || (M.meta.connections || []).some((c) => /cibc/i.test(c.inst || "") && c.status !== "active");
    const estimated = now > L.asOf && sched.length > posted.length;
    const count = estimated ? sched.length : posted.length;
    const balance = Math.max(0, Math.round((Number(L.balance) - pay * count) * 100) / 100);
    const original = Number(L.original) || 0, paid = Math.max(0, original - balance);
    const left = balance > 0.005 ? Math.ceil(balance / pay - 1e-9) : 0;
    // next payment: first scheduled due date after the last payment not yet covered by a posted debit (or, if estimated, not yet passed)
    let next = null, nextAmt = 0;
    if (balance > 0.005) {
      const covered = posted.slice();
      for (let k = 0; k < 600; k++) {
        const d = addMonthsDate(L.nextDue, k); if (d <= last) continue;
        const i = covered.findIndex((p) => Math.abs(daysBetween(d, p.d)) <= 6);
        if (i >= 0) { covered.splice(i, 1); continue; }
        if (estimated && d <= now) continue;
        next = d; break;
      }
      nextAmt = Math.min(pay, balance);
    }
    const payoffDate = left && next ? addMonthsDate(next, left - 1) : null;
    const finalPay = left ? Math.round((balance - pay * (left - 1)) * 100) / 100 : 0;
    return { L, history, posted, sched, estimated, cibcStale, balance, original, paid, pctPaid: original ? paid / original : 0, left, next, nextAmt,
      payoffDate, finalPay, pay };
  }

  /* ---------- small components ---------- */
  function Ring({ value, max, size, tone, label, sub, light }) {
    const s = size || 56, w = s > 70 ? 7 : 5, r = (s - w) / 2, c = 2 * Math.PI * r, f = clamp(value / (max || 10), 0, 1);
    return html`<div className=${"fin-ring" + (s > 70 ? " lg" : "")} style=${{ width: s, height: s }} role="img" aria-label=${"Score " + label}>
      <svg width=${s} height=${s}><circle cx=${s / 2} cy=${s / 2} r=${r} stroke=${light ? "rgba(255,255,255,.25)" : "var(--surface-2)"} strokeWidth=${w} fill="none" />
        <circle cx=${s / 2} cy=${s / 2} r=${r} stroke=${light ? "#fff" : toneVar[tone] || "var(--accent)"} strokeWidth=${w} fill="none" strokeLinecap="round" strokeDasharray=${c} strokeDashoffset=${c * (1 - f)} style=${{ transition: "stroke-dashoffset .5s" }} /></svg>
      <b>${label}</b>${sub ? html`<small>${sub}</small>` : null}</div>`;
  }
  function Bar({ value, max, pace, thick }) {
    const f = max > 0 ? value / max : value > 0 ? 1 : 0;
    const cls = f > 1 ? "over" : pace != null && max > 0 && value > pace * 1.0001 ? "warn" : "";
    return html`<div className=${"fin-bar" + (thick ? " thick" : "")} role="progressbar" aria-valuenow=${Math.round(f * 100)} aria-valuemin="0" aria-valuemax="100">
      <i className=${cls} style=${{ width: clamp(f * 100, 0, 100) + "%" }}></i>
      ${pace != null && max > 0 ? html`<span className="fin-pace" style=${{ left: "calc(" + clamp(pace / max * 100, 0, 100) + "% - 1px)" }} title="Pace"></span>` : null}</div>`;
  }
  function MonthPicker({ value, months, onChange }) {
    const i = months.indexOf(value);
    return html`<div className="fin-mp"><button onClick=${() => onChange(months[i - 1])} disabled=${i <= 0} aria-label="Previous month">‹</button>
      <span>${monthName(value)}</span><button onClick=${() => onChange(months[i + 1])} disabled=${i < 0 || i >= months.length - 1} aria-label="Next month">›</button></div>`;
  }
  function Dialog({ title, onClose, children, wide }) {
    useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
    return html`<div className="overlay" onMouseDown=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className=${"dialog sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label=${title} style=${{ paddingBottom: 22 }}>
        <div className="fin-sum"><h2>${title}</h2><button className="btn quiet sm" onClick=${onClose}>Close</button></div>
        ${children}
      </div></div>`;
  }
  const catOf = (M, t) => M.catBy[t.c] || null;
  const KIND = { fixed: "Bill (not counted)", xfer: "Transfer", card: "Card payment", income: "Income", debt: "Loan payment", borrow: "Cash advance", property: "Property account", excluded: "Not counted" };
  const ICO = { fixed: "🧾", xfer: "🔄", card: "💳", income: "💰", debt: "🎓", borrow: "⚠️", property: "🏠", excluded: "·" };
  function txIcon(M, t) { const c = t.k === "spend" ? catOf(M, t) : null; return c ? c.emoji || "•" : ICO[t.k] || "•"; }
  function txSub(M, t) {
    const c = t.k === "spend" ? catOf(M, t) : null;
    const a = M.acctBy[t.acct];
    return [c ? c.label : KIND[t.k] || t.k, t.acct === "manual" ? "Added by you" : a ? a.label + (a.mask ? " ··" + a.mask : "") : t.acct].join(" · ");
  }
  function TxRow({ M, t, onOpen, showDate }) {
    const inflow = t.a > 0, c = t.k === "spend" ? catOf(M, t) : null;
    return html`<button className="fin-li" onClick=${() => onOpen(t)}>
      <span className="fin-ico" style=${c ? { background: c.color + "2E" } : null}>${txIcon(M, t)}</span>
      <span className="fin-main"><span className=${"fin-t" + (t.x ? " fin-x" : "")}>${t.n}${t.p ? html`<span className="fin-badge warn">pending</span>` : null}${t.f === "unclear" && !t.ov ? html`<span className="fin-badge acc">tag me</span>` : null}${t.manual ? html`<span className="fin-badge ok">manual</span>` : null}${t.x ? html`<span className="fin-badge">excluded</span>` : null}</span>
        <span className="fin-s">${showDate ? shortDate(t.d) + " · " : ""}${txSub(M, t)}${t.note ? " · 📝 " + t.note : ""}</span></span>
      <span className=${"fin-amt" + (inflow ? " fin-pos" : "") + (t.x || t.k !== "spend" ? " fin-mut" : "")}>${inflow ? "+" : "−"}${fmt(t.a, 2)}</span></button>`;
  }

  /* ---------- flags ---------- */
  function flagsFor(M) {
    const out = [], now = M.now, ym = now.slice(0, 7), A = M.meta.accounts || [];
    (M.meta.connections || []).forEach((c) => {
      if (c.status !== "active") {
        const last = A.filter((a) => a.inst === c.inst).reduce((m, a) => (a.lastTx && a.lastTx > m ? a.lastTx : m), "");
        out.push({ tone: "warn", icon: "🔌", title: c.inst + " connection needs reconnecting", text: "Its balances and transactions are stale" + (last ? " (latest transaction " + shortDate(last) + ")" : "") + ". Spending from it may be missing." });
      }
    });
    const adv = M.tx.filter((t) => t.k === "borrow" && daysBetween(t.d, now) <= 75);
    if (adv.length) out.push({ tone: "bad", icon: "🔥", title: "Cash advances are charging interest", text: adv.map((t) => fmt(t.a, 0) + " on " + shortDate(t.d)).join(", ") + ". Cash advances accrue interest from day one, so paying them down first saves the most." });
    const intr = M.tx.filter((t) => t.k === "fixed" && t.c === "fees" && /INTEREST|ADV/i.test(t.raw || t.n) && t.d.slice(0, 7) === ym && t.a < 0);
    if (intr.length) out.push({ tone: "warn", icon: "💸", title: "Interest charged this month: " + fmt(-sum(intr, (t) => t.a), 2), text: intr.map((t) => t.n + " (" + shortDate(t.d) + ")").join(", ") });
    const share = M.ref.mortgage && M.ref.mortgage.share;
    if (share) {
      const got = M.tx.filter((t) => t.k === "xfer" && t.c === "share" && t.a < 0 && t.d.slice(0, 7) === ym);
      const prev = M.tx.filter((t) => t.k === "xfer" && t.c === "share" && t.a < 0 && t.d.slice(0, 7) === addMonths(ym, -1));
      const usualDay = prev.length ? Number(prev[0].d.slice(8, 10)) : 16;
      const from = M.acctBy[M.ref.mortgage.shareFrom];
      if (!got.length) out.push({ tone: Number(now.slice(8, 10)) > usualDay + 2 ? "bad" : "info", icon: "🏠", title: "Mortgage share (" + fmt(share, 0) + ") not seen yet this month",
        text: "Usually around the " + usualDay + "th." + (from && from.stale ? " That account's connection is stale, so it may already have gone through." : "") });
    }
    const unclear = M.tx.filter((t) => t.f === "unclear" && !t.ov && daysBetween(t.d, now) <= 45);
    if (unclear.length) out.push({ tone: "info", icon: "🏷️", title: unclear.length + " e-transfer" + (unclear.length > 1 ? "s" : "") + " to tag", text: "Recipient isn't shown, so they're counted under " + ((M.catBy.misc || {}).label || "misc") + ". Open one in Transactions to recategorize or exclude it." });
    const by = M.byMonthCat[ym] || {};
    const over = M.cats.filter((c) => (by[c.key] || 0) > c.budget && c.budget >= 0);
    if (over.length) out.push({ tone: "bad", icon: "📛", title: over.length + " categor" + (over.length > 1 ? "ies" : "y") + " over budget", text: over.map((c) => c.label + " " + fmt(by[c.key], 0) + " / " + fmt(c.budget, 0)).join(" · ") });
    const cancel = (M.meta.bills || []).filter((b) => b.cancel && !(M.billsPrefs.cancelled && M.billsPrefs.cancelled[b.id]));
    cancel.forEach((b) => { const n = nextDate(b, now); out.push({ tone: "info", icon: "✂️", title: "Cancel candidate: " + b.name + " (~" + fmt(b.monthly, 0) + "/mo)", text: b.cancel + (n ? ". Next charge expected around " + shortDate(n) + "." : "") }); });
    const pend = M.tx.filter((t) => t.p).length;
    if (pend) out.push({ tone: "", icon: "⏳", title: pend + " pending transaction" + (pend > 1 ? "s" : ""), text: "Amounts can still change when they post." });
    return out;
  }
  function Flags({ flags, limit }) {
    const [all, setAll] = useState(false);
    const list = all || !limit ? flags : flags.slice(0, limit);
    if (!flags.length) return html`<div className="fin-flag" style=${{ background: "var(--ok-soft)", color: "var(--ok)" }}><span>✅</span><div><b>All clear</b><span>No warnings right now.</span></div></div>`;
    return html`<div className="fin-flags">${list.map((f, i) => html`<div key=${i} className=${"fin-flag " + f.tone}><span aria-hidden="true">${f.icon}</span><div><b>${f.title}</b><span>${f.text}</span></div></div>`)}
      ${limit && flags.length > limit ? html`<button className="btn quiet sm fin-more" onClick=${() => setAll(!all)}>${all ? "Show fewer" : "Show all " + flags.length}</button>` : null}</div>`;
  }

  /* ---------- Overview ---------- */
  function Overview({ M, go, openTx }) {
    const now = M.now, ym = now.slice(0, 7), P = paceFor(M, ym), B = balances(M);
    const dayT = M.totalBudget / P.days, spentToday = M.byDay[now] || 0;
    const wk = monday(now), wkDays = daysBetween(wk, now) + 1, wkSpent = spentBetween(M, wk, now), wkPace = M.weekly * wkDays / 7;
    const yest = addDays(now, -1), spentY = M.byDay[yest] || 0;
    const loc = (M.meta.accounts || []).find((a) => a.type === "loan");
    const locInt = loc ? (loc.balance || 0) * (loc.rate || 0) / 100 / 12 : 0;
    const flags = flagsFor(M), up = upcoming(M, 21).slice(0, 5);
    const by = M.byMonthCat[ym] || {};
    const top = M.cats.map((c) => Object.assign({ spent: by[c.key] || 0 }, c)).sort((a, b) => b.spent - a.spent).slice(0, 4);
    const recent = M.spendTx.slice(0, 5);
    const lag = M.lastData && M.lastData < now;
    const mand = M.ref.mandatoryMonthly || 0, subs = sum((M.meta.bills || []).filter((b) => b.kind === "subscription" && !(M.billsPrefs.cancelled || {})[b.id]), (b) => b.monthly);
    return html`<div className="or-panel">
      <section className="fin-card fin-hero" aria-label="This month">
        <div className="fin-hero-row">
          <div><p className="fin-lbl">${monthName(ym)} · day ${P.elapsed} of ${P.days}</p>
            <div className="fin-big">${signed(P.diff, 0)}</div>
            <p className="fin-cap">${P.diff >= 0 ? "under" : "over"} pace · ${fmt(P.spent, 0)} spent of ${fmt(P.pace, 0)} pace target</p></div>
          <${Ring} value=${P.score} max=${10} size=${86} light label=${P.score + "/10"} />
        </div>
        <${Bar} value=${P.spent} max=${M.totalBudget} pace=${P.pace} thick />
        <div className="fin-sum"><span className="fin-cap">${fmt(Math.max(0, P.left), 0)} left of ${fmt(M.totalBudget, 0)} flexible budget</span>
          <span className="fin-cap">${P.perDayLeft != null ? (P.perDayLeft > 0 ? fmt(P.perDayLeft, 0) + "/day for the rest of the month" : "Budget used up") : ""}</span></div>
      </section>
      <div className="fin-grid four">
        <${Tile} label="Today" diff=${dayT - spentToday} spent=${spentToday} target=${dayT} note=${lag && !spentToday ? "Card purchases can take a day to post" : null} />
        <${Tile} label="Yesterday" diff=${dayT - spentY} spent=${spentY} target=${dayT} />
        <${Tile} label=${"This week · " + wkDays + "/7 days"} diff=${wkPace - wkSpent} spent=${wkSpent} target=${wkPace} />
        <div className="fin-card fin-tile"><p className="fin-lbl">Student line interest</p><div className="fin-mid fin-num fin-neg">${fmt(locInt, 0)}</div>
          <p className="fin-cap">this month · about ${fmt(locInt * 12 / 365, 2)} a day at ${loc ? loc.rate : "?"}%</p></div>
      </div>
      <div className="fin-grid two-sm">
        <section className="fin-card"><h3>Net worth<span className="fin-sp"></span><button className="btn quiet sm" onClick=${() => go("accounts")}>Accounts ›</button></h3>
          <div className=${"fin-big " + (B.net >= 0 ? "fin-pos" : "")}>${money(B.net, 0)}</div>
          <p className="fin-cap">${B.home ? "Includes your share of the home and mortgage" : "Excludes the home and mortgage. Add a home value in settings to include them."}</p>
          <dl className="fin-kv"><dt>Cash</dt><dd>${fmt(B.cash, 0)}</dd><dt>Investments</dt><dd>${fmt(B.invest, 0)}</dd><dt>Cards owed</dt><dd>${money(-B.cards, 0)}</dd>
            <dt>Student line</dt><dd>${money(-B.loc, 0)}</dd><dt>Mortgage (your ${pct(B.share)})</dt><dd>${money(-B.mtgShare, 0)}</dd><dt><b>Total owed</b></dt><dd><b>${fmt(B.owed, 0)}</b></dd></dl>
        </section>
        <section className="fin-card"><h3>Coming up<span className="fin-sp"></span><button className="btn quiet sm" onClick=${() => go("bills")}>Bills ›</button></h3>
          <div className="fin-list">${up.length ? up.map((u, i) => html`<div key=${i} className="fin-up"><div className="fin-date"><b>${u.d.slice(8, 10)}</b><small>${monthName(u.d.slice(0, 7), true)}</small></div>
            <div className="fin-main" style=${{ minWidth: 0 }}><div className="fin-t" style=${{ fontWeight: 500, fontSize: 14.5 }}>${u.name}${u.cancel ? html`<span className="fin-badge acc">cancel?</span>` : null}</div><div className="fin-s fin-mut" style=${{ fontSize: 12.5 }}>${u.kind === "debt" ? "Payment due" : u.kind === "mandatory" ? "Mandatory · estimated" : "Subscription · estimated"} · in ${daysBetween(now, u.d)} d</div></div>
            <span className="fin-amt fin-num">${u.amount != null ? fmt(u.amount, 2) : ""}</span></div>`) : html`<p className="fin-cap">Nothing in the next 3 weeks.</p>`}</div>
          <p className="fin-cap">Fixed costs ${fmt(mand, 0)}/mo · subscriptions ${fmt(subs, 0)}/mo · income ${fmt(M.income, 0)}/mo</p>
        </section>
      </div>
      <section className="fin-card"><h3>Heads-up</h3><${Flags} flags=${flags} limit=${4} /></section>
      <div className="fin-grid two-sm">
        <section className="fin-card"><h3>Top categories<span className="fin-sp"></span><button className="btn quiet sm" onClick=${() => go("budget")}>Budget ›</button></h3>
          ${top.map((c) => html`<div key=${c.key} style=${{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div className="fin-sum"><span>${c.emoji} ${c.label}</span><span className="fin-num" style=${{ fontSize: 13 }}>${fmt(c.spent, 0)} / ${fmt(c.budget, 0)}</span></div>
            <${Bar} value=${c.spent} max=${c.budget} pace=${c.budget * P.elapsed / P.days} /></div>`)}
        </section>
        <section className="fin-card"><h3>Recent spending<span className="fin-sp"></span><button className="btn quiet sm" onClick=${() => go("tx")}>All ›</button></h3>
          <div className="fin-list">${recent.map((t) => html`<${TxRow} key=${t.id} M=${M} t=${t} onOpen=${openTx} showDate />`)}</div></section>
      </div>
    </div>`;
  }
  function Tile({ label, diff, spent, target, note }) {
    const s = score(spent, target), tone = scoreTone(s);
    return html`<div className="fin-card fin-tile"><p className="fin-lbl">${label}</p>
      <div className="fin-row"><div className=${"fin-mid fin-num " + (diff >= 0 ? "fin-pos" : "fin-neg")}>${signed(diff, 0)}</div><${Ring} value=${s} max=${10} size=${44} tone=${tone} label=${String(s)} /></div>
      <p className="fin-cap">${fmt(spent, 0)} of ${fmt(target, 0)}${note ? " · " + note : ""}</p></div>`;
  }

  /* ---------- Budget ---------- */
  function BudgetView({ M, month, setMonth, onEdit, go, setFilter }) {
    const P = paceFor(M, month), by = M.byMonthCat[month] || {};
    const frac = P.cur ? P.elapsed / P.days : P.past ? 1 : 0;
    const rows = M.cats.map((c) => Object.assign({ spent: by[c.key] || 0 }, c));
    const fixed = M.tx.filter((t) => t.k === "fixed" && !t.x && t.d.slice(0, 7) === month);
    const fixedSum = -sum(fixed, (t) => t.a);
    const income = sum(M.tx.filter((t) => t.k === "income" && t.d.slice(0, 7) === month), (t) => t.a);
    return html`<div className="or-panel">
      <div className="fin-toolbar"><${MonthPicker} value=${month} months=${M.months} onChange=${setMonth} /><span style=${{ flex: 1 }}></span><button className="btn ghost sm" onClick=${onEdit}>Edit budgets</button></div>
      <section className="fin-card">
        <div className="fin-hero-row"><div><p className="fin-lbl">Flexible spending</p><div className="fin-big">${fmt(P.spent, 0)} <span className="fin-mut" style=${{ fontSize: 18 }}>/ ${fmt(M.totalBudget, 0)}</span></div>
          <p className="fin-cap">${P.cur ? "Pace target today " + fmt(P.pace, 0) + " · " : ""}${signed(P.cur ? P.diff : M.totalBudget - P.spent, 0)} ${P.cur ? "vs pace" : "vs budget"} · daily target ${fmt(P.daily, 2)}</p></div>
          <${Ring} value=${P.cur ? P.score : score(P.spent, M.totalBudget)} max=${10} size=${72} tone=${scoreTone(P.cur ? P.score : score(P.spent, M.totalBudget))} label=${(P.cur ? P.score : score(P.spent, M.totalBudget)) + "/10"} /></div>
        <${Bar} value=${P.spent} max=${M.totalBudget} pace=${P.cur ? P.pace : null} thick />
      </section>
      <section className="fin-card"><h3>By category<span className="fin-sp"></span><span className="fin-cap">${P.cur ? "| marks where you should be today" : ""}</span></h3>
        <div className="fin-list">${rows.map((c) => {
          const left = c.budget - c.spent, over = c.spent > c.budget, ahead = !over && P.cur && c.spent > c.budget * frac;
          return html`<button key=${c.key} className="fin-cat" onClick=${() => { setFilter({ month, cat: c.key }); go("tx"); }}>
            <span className="fin-ico" style=${{ background: c.color + "2E" }}>${c.emoji}</span>
            <span className="fin-t">${c.label}</span>
            <span className="fin-r">${fmt(c.spent, 0)} / ${fmt(c.budget, 0)}<br /><span className=${over ? "fin-neg" : ahead ? "fin-warn" : "fin-pos"} style=${{ fontSize: 11.5 }}>${over ? fmt(-left, 0) + " over" : fmt(left, 0) + " left"}</span></span>
            <${Bar} value=${c.spent} max=${c.budget} pace=${P.cur ? c.budget * frac : null} /></button>`;
        })}</div></section>
      <div className="fin-grid two-sm">
        <section className="fin-card"><h3>Income this month</h3><div className="fin-mid fin-num fin-pos">${fmt(income, 2)}</div><p className="fin-cap">Expected about ${fmt(M.income, 0)}/mo take-home (paid twice a month)</p></section>
        <section className="fin-card"><h3>Bills & fixed (not in budget)</h3><div className="fin-mid fin-num">${fmt(fixedSum, 2)}</div><p className="fin-cap">${fixed.length} charges: internet, phone, insurance, parking, fees. The mortgage share, loan and card payments are left out too.</p></section>
      </div>
    </div>`;
  }
  function BudgetDialog({ M, onSave, onClose }) {
    const [v, setV] = useState(() => { const o = {}; M.cats.forEach((c) => { o[c.key] = String(c.budget); }); return o; });
    const total = sum(M.cats, (c) => Number(v[c.key]) || 0);
    return html`<${Dialog} title="Monthly budgets" onClose=${onClose}>
      <p className="fin-cap">Daily target = total ÷ days in the month. Weekly target = total × 12 ÷ 52.</p>
      <div className="fin-bud-edit">${M.cats.map((c) => html`<${React.Fragment} key=${c.key}><span>${c.emoji}</span><label htmlFor=${"b-" + c.key}>${c.label}</label>
        <input id=${"b-" + c.key} className="input" inputMode="decimal" value=${v[c.key]} onChange=${(e) => setV(Object.assign({}, v, { [c.key]: e.target.value }))} /></${React.Fragment}>`)}</div>
      <div className="fin-sum"><b>Total ${fmt(total, 0)}/mo</b><span className="fin-cap">${fmt(total * 12 / 52, 2)}/week</span></div>
      <div className="dialog-actions" style=${{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button className="btn quiet" onClick=${() => onSave(null)}>Reset to defaults</button>
        <button className="btn primary" onClick=${() => { const o = {}; M.cats.forEach((c) => { const n = Number(v[c.key]); if (isFinite(n) && n >= 0) o[c.key] = Math.round(n * 100) / 100; }); onSave(o); }}>Save</button></div>
    </${Dialog}>`;
  }

  /* ---------- Transactions ---------- */
  const KIND_FILTERS = [["spend", "Spending"], ["all", "Everything"], ["income", "Income"], ["other", "Bills & transfers"], ["excluded", "Excluded"]];
  function TxView({ M, filter, setFilter, openTx, onAdd }) {
    const [q, setQ] = useState("");
    const f = Object.assign({ month: "all", cat: "all", acct: "all", kind: "spend" }, filter);
    const set = (k, v) => setFilter(Object.assign({}, f, { [k]: v }));
    const accts = Array.from(new Set(M.tx.map((t) => t.acct)));
    const ql = q.trim().toLowerCase();
    const list = M.tx.filter((t) => {
      if (f.month !== "all" && t.d.slice(0, 7) !== f.month) return false;
      if (f.acct !== "all" && t.acct !== f.acct) return false;
      if (f.kind === "spend" && (t.k !== "spend" || t.x)) return false;
      if (f.kind === "income" && t.k !== "income") return false;
      if (f.kind === "other" && (t.k === "spend" || t.k === "income")) return false;
      if (f.kind === "excluded" && !t.x) return false;
      if (f.cat !== "all" && (t.k !== "spend" || t.c !== f.cat)) return false;
      if (ql && !((t.n + " " + (t.raw || "") + " " + (t.note || "") + " " + txSub(M, t)).toLowerCase().includes(ql) || String(Math.abs(t.a)).includes(ql))) return false;
      return true;
    });
    const [limit, setLimit] = useState(150);
    useEffect(() => setLimit(150), [q, f.month, f.cat, f.acct, f.kind]);
    const shown = list.slice(0, limit);
    const total = -sum(list.filter((t) => t.k === "spend" && !t.x), (t) => t.a);
    const groups = []; let cur = null;
    shown.forEach((t) => { if (!cur || cur.d !== t.d) { cur = { d: t.d, items: [] }; groups.push(cur); } cur.items.push(t); });
    return html`<div className="or-panel">
      <div className="fin-toolbar">
        <label className="search">${I.search()}<input type="search" placeholder="Search merchant, note, amount" value=${q} onInput=${(e) => setQ(e.target.value)} aria-label="Search transactions" /></label>
        <button className="btn primary" onClick=${onAdd}>${I.plus()}<span>Add</span></button></div>
      <div className="fin-toolbar">
        <select className="select" value=${f.month} onChange=${(e) => set("month", e.target.value)} aria-label="Month"><option value="all">All months</option>${M.months.slice().reverse().map((m) => html`<option key=${m} value=${m}>${monthName(m)}</option>`)}</select>
        <select className="select" value=${f.cat} onChange=${(e) => set("cat", e.target.value)} aria-label="Category"><option value="all">All categories</option>${M.cats.map((c) => html`<option key=${c.key} value=${c.key}>${c.emoji} ${c.label}</option>`)}</select>
        <select className="select" value=${f.acct} onChange=${(e) => set("acct", e.target.value)} aria-label="Account"><option value="all">All accounts</option>${accts.map((a) => html`<option key=${a} value=${a}>${a === "manual" ? "Added by you" : M.acctBy[a] ? M.acctBy[a].label + " ··" + M.acctBy[a].mask : a}</option>`)}</select>
      </div>
      <div className="fin-seg" role="group" aria-label="Show">${KIND_FILTERS.map(([k, l]) => html`<button key=${k} aria-pressed=${f.kind === k} onClick=${() => set("kind", k)}>${l}</button>`)}</div>
      <div className="fin-sum"><span className="fin-cap">${list.length} transaction${list.length === 1 ? "" : "s"}</span><span className="fin-cap">Counted spending <b className="fin-num">${fmt(total, 2)}</b></span></div>
      <section className="fin-card" style=${{ paddingTop: 4 }}>
        ${groups.length ? groups.map((g) => html`<div key=${g.d}><div className="fin-day"><span>${dayLabel(g.d)}</span><span className="fin-num">${(() => { const s = -sum(g.items.filter((t) => t.k === "spend" && !t.x), (t) => t.a); return s ? fmt(s, 2) : ""; })()}</span></div>
          <div className="fin-list">${g.items.map((t) => html`<${TxRow} key=${t.id} M=${M} t=${t} onOpen=${openTx} />`)}</div></div>`)
          : html`<div className="fin-empty"><span className="fin-ico">🔍</span><span>No transactions match.</span></div>`}
        ${list.length > limit ? html`<button className="btn ghost" onClick=${() => setLimit(limit + 200)}>Show more (${list.length - limit} left)</button>` : null}
      </section></div>`;
  }
  function TxDialog({ M, t, onSave, onDelete, onClose }) {
    const o = t.ov || {};
    const [cat, setCat] = useState(o.c || "");
    const [x, setX] = useState(!!o.x);
    const [note, setNote] = useState(o.note || t.note || "");
    const [man, setMan] = useState(t.manual ? { d: t.d, amount: String(-t.a), n: t.n, c: t.c } : null);
    const orig = t.k === "spend" && !o.c ? t.c : null;
    const a = M.acctBy[t.acct];
    return html`<${Dialog} title=${t.manual ? "Edit entry" : t.n} onClose=${onClose}>
      ${!t.manual ? html`<dl className="fin-kv"><dt>Amount</dt><dd className=${t.a > 0 ? "fin-pos" : ""}>${t.a > 0 ? "+" : "−"}${fmt(t.a, 2)}</dd><dt>Date</dt><dd>${dayLabel(t.d)}</dd>
        <dt>Account</dt><dd>${a ? a.label + " ··" + a.mask : t.acct}</dd><dt>Bank description</dt><dd style=${{ whiteSpace: "normal", fontSize: 12 }}>${t.raw || t.n}</dd>
        <dt>Counted as</dt><dd>${t.k === "spend" ? (M.catBy[t.c] || {}).label || t.c : KIND[t.k] || t.k}${t.p ? " · pending" : ""}</dd></dl>`
      : html`<div className="fin-form"><div className="fin-2"><label className="field"><span className="field-label">Date</span><input className="input" type="date" value=${man.d} onChange=${(e) => setMan(Object.assign({}, man, { d: e.target.value }))} /></label>
          <label className="field"><span className="field-label">Amount ($)</span><input className="input" inputMode="decimal" value=${man.amount} onChange=${(e) => setMan(Object.assign({}, man, { amount: e.target.value }))} /></label></div>
          <label className="field"><span className="field-label">Description</span><input className="input" value=${man.n} onChange=${(e) => setMan(Object.assign({}, man, { n: e.target.value }))} /></label></div>`}
      <div className="fin-form">
        <label className="field"><span className="field-label">Category</span>
          <select className="select" value=${t.manual ? man.c : cat} onChange=${(e) => (t.manual ? setMan(Object.assign({}, man, { c: e.target.value })) : setCat(e.target.value))}>
            ${!t.manual ? html`<option value="">Automatic${orig ? " (" + ((M.catBy[orig] || {}).label || orig) + ")" : t.k !== "spend" ? " (" + (KIND[t.k] || t.k) + ")" : ""}</option>` : null}
            ${M.cats.map((c) => html`<option key=${c.key} value=${c.key}>${c.emoji} ${c.label}</option>`)}
            ${!t.manual ? html`<option value="_fixed">🧾 Bill / fixed cost (not counted)</option>` : null}
            ${!t.manual ? html`<option value="_xfer">🔄 Transfer (not counted)</option>` : null}
          </select></label>
        ${!t.manual ? html`<label className="switch"><input type="checkbox" checked=${x} onChange=${(e) => setX(e.target.checked)} /><span className="track"><span className="thumb"></span></span>Exclude from budget and totals</label>` : null}
        <label className="field"><span className="field-label">Note</span><textarea className="input" rows="2" value=${note} onInput=${(e) => setNote(e.target.value)} placeholder="What was this for?"></textarea></label>
      </div>
      <div style=${{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
        ${t.manual ? html`<button className="btn danger" onClick=${() => onDelete(t)}>Delete entry</button>` : t.ov ? html`<button className="btn quiet" onClick=${() => onSave(t, null)}>Reset to automatic</button>` : html`<span></span>`}
        <button className="btn primary" onClick=${() => {
          if (t.manual) { const n = Number(man.amount); if (!man.d || !isFinite(n)) return; onSave(t, { d: man.d, amount: Math.round(n * 100) / 100, n: (man.n || "Manual entry").slice(0, 80), c: man.c, note: note.slice(0, 500) }); }
          else onSave(t, cat || x || note.trim() ? { c: cat || null, x: x || null, note: note.trim().slice(0, 500) || null, at: Date.now() } : null);
        }}>Save</button></div>
    </${Dialog}>`;
  }
  function AddDialog({ M, onSave, onClose }) {
    const [v, setV] = useState({ d: M.now, amount: "", n: "", c: "dining", note: "" });
    const set = (k) => (e) => setV(Object.assign({}, v, { [k]: e.target.value }));
    const n = Number(v.amount);
    return html`<${Dialog} title="Add a transaction" onClose=${onClose}>
      <p className="fin-cap">For cash, Venmo-style payments or anything the bank feed misses. Use a negative amount for a refund.</p>
      <div className="fin-form"><div className="fin-2"><label className="field"><span className="field-label">Date</span><input className="input" type="date" value=${v.d} onChange=${set("d")} /></label>
        <label className="field"><span className="field-label">Amount ($)</span><input className="input" inputMode="decimal" placeholder="0.00" value=${v.amount} onChange=${set("amount")} autoFocus /></label></div>
        <label className="field"><span className="field-label">Description</span><input className="input" placeholder="e.g. Cash at the farmers market" value=${v.n} onChange=${set("n")} /></label>
        <label className="field"><span className="field-label">Category</span><select className="select" value=${v.c} onChange=${set("c")}>${M.cats.map((c) => html`<option key=${c.key} value=${c.key}>${c.emoji} ${c.label}</option>`)}</select></label>
        <label className="field"><span className="field-label">Note</span><input className="input" value=${v.note} onChange=${set("note")} /></label></div>
      <div style=${{ display: "flex", justifyContent: "flex-end" }}><button className="btn primary" disabled=${!v.d || !v.amount || !isFinite(n)}
        onClick=${() => onSave({ d: v.d, amount: Math.round(n * 100) / 100, n: (v.n.trim() || "Manual entry").slice(0, 80), c: v.c, note: v.note.trim().slice(0, 500), createdAt: Date.now() })}>Add</button></div>
    </${Dialog}>`;
  }

  /* ---------- Trends ---------- */
  function MonthlyBars({ M }) {
    const months = M.months.slice(-6), W = 640, H = 230, padL = 44, padB = 26, padT = 12;
    const totals = months.map((m) => M.byMonth[m] || 0);
    const max = Math.max(M.totalBudget * 1.1, ...totals) || 1;
    const bw = Math.min(64, (W - padL - 10) / months.length * 0.6), step = (W - padL - 10) / months.length;
    const y = (v) => padT + (H - padT - padB) * (1 - v / max);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f / 500) * 500).filter((v, i, a) => a.indexOf(v) === i);
    return html`<svg className="fin-chart" viewBox=${"0 0 " + W + " " + H} role="img" aria-label="Spending per month by category">
      ${ticks.map((v) => html`<g key=${v}><line className="grid" x1=${padL} x2=${W} y1=${y(v)} y2=${y(v)} /><text x=${padL - 6} y=${y(v) + 3} textAnchor="end">${v >= 1000 ? "$" + v / 1000 + "k" : "$" + v}</text></g>`)}
      ${months.map((m, i) => { let acc = 0; const x = padL + step * i + (step - bw) / 2; const by = M.byMonthCat[m] || {};
        return html`<g key=${m}>${M.cats.map((c) => { const v = Math.max(0, by[c.key] || 0); if (!v) return null; const y0 = y(acc), y1 = y(acc + v); acc += v;
            return html`<rect key=${c.key} x=${x} y=${y1} width=${bw} height=${Math.max(0, y0 - y1)} fill=${c.color} rx="2"><title>${c.label + ": " + fmt(v, 0)}</title></rect>`; })}
          <text x=${x + bw / 2} y=${H - 8} textAnchor="middle">${monthName(m, true)}</text>
          <text x=${x + bw / 2} y=${y(totals[i]) - 5} textAnchor="middle" style=${{ fill: "var(--fg)", fontWeight: 600 }}>${"$" + (totals[i] / 1000).toFixed(1) + "k"}</text></g>`; })}
      <line x1=${padL} x2=${W} y1=${y(M.totalBudget)} y2=${y(M.totalBudget)} stroke="var(--accent-text)" strokeWidth="1.5" strokeDasharray="5 4" />
      <text x=${W - 2} y=${y(M.totalBudget) - 5} textAnchor="end" style=${{ fill: "var(--accent-text)" }}>budget</text></svg>`;
  }
  function Cumulative({ M, month }) {
    const days = dim(month), P = paceFor(M, month), W = 640, H = 220, padL = 44, padB = 22, padT = 10;
    const pts = []; let acc = 0; const lastDay = P.cur ? P.elapsed : P.past ? days : 0;
    for (let d = 1; d <= lastDay; d++) { acc += M.byDay[month + "-" + pad(d)] || 0; pts.push([d, acc]); }
    const max = Math.max(M.totalBudget, acc) * 1.08 || 1;
    const x = (d) => padL + (W - padL - 8) * (d / days), y = (v) => padT + (H - padT - padB) * (1 - v / max);
    const line = pts.map((p, i) => (i ? "L" : "M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1)).join(" ");
    const area = pts.length ? "M" + x(0) + " " + y(0) + " " + pts.map((p) => "L" + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1)).join(" ") + " L" + x(pts[pts.length - 1][0]) + " " + y(0) + "Z" : "";
    const over = acc > M.totalBudget * lastDay / days;
    const ticks = [0, 0.5, 1].map((f) => Math.round(max * f / 250) * 250);
    return html`<svg className="fin-chart" viewBox=${"0 0 " + W + " " + H} role="img" aria-label="Cumulative spending versus pace">
      <defs><linearGradient id="finArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor=${over ? "var(--danger)" : "var(--ok)"} stopOpacity=".28" /><stop offset="1" stopColor=${over ? "var(--danger)" : "var(--ok)"} stopOpacity="0" /></linearGradient></defs>
      ${ticks.map((v) => html`<g key=${v}><line className="grid" x1=${padL} x2=${W} y1=${y(v)} y2=${y(v)} /><text x=${padL - 6} y=${y(v) + 3} textAnchor="end">${"$" + (v >= 1000 ? (v / 1000).toFixed(1) + "k" : v)}</text></g>`)}
      ${[1, 8, 15, 22, days].map((d) => html`<text key=${d} x=${x(d)} y=${H - 6} textAnchor="middle">${d}</text>`)}
      <line x1=${x(0)} y1=${y(0)} x2=${x(days)} y2=${y(M.totalBudget)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="5 4" />
      <text x=${x(days) - 4} y=${y(M.totalBudget) + 14} textAnchor="end">pace</text>
      ${area ? html`<path d=${area} fill="url(#finArea)" />` : null}
      ${line ? html`<path d=${line} fill="none" stroke=${over ? "var(--danger)" : "var(--ok)"} strokeWidth="2.5" strokeLinejoin="round" />` : null}
      ${pts.length ? html`<circle cx=${x(pts[pts.length - 1][0])} cy=${y(acc)} r="4.5" fill=${over ? "var(--danger)" : "var(--ok)"} />` : null}
    </svg>`;
  }
  function Heatmap({ M, month }) {
    const days = dim(month), first = (parse(month + "-01").getDay() + 6) % 7, daily = M.totalBudget / days, cells = [];
    for (let i = 0; i < first; i++) cells.push(null);
    for (let d = 1; d <= days; d++) cells.push(month + "-" + pad(d));
    return html`<div className="fin-heat">${["M", "T", "W", "T", "F", "S", "S"].map((h, i) => html`<div key=${"h" + i} className="h">${h}</div>`)}
      ${cells.map((c, i) => { if (!c) return html`<div key=${i}></div>`; const v = M.byDay[c] || 0, fut = c > M.now;
        const lvl = fut ? "fut" : v <= 0 ? "l0" : v <= daily ? "l1" : v <= daily * 2 ? "l2" : "l3";
        return html`<div key=${i} className=${"c " + lvl + (c === M.now ? " today" : "")} title=${dayLabel(c) + ": " + fmt(v, 2)}><span>${Number(c.slice(8))}</span><em>${!fut && v ? "$" + Math.round(v) : ""}</em></div>`; })}</div>`;
  }
  function TrendsView({ M, month, setMonth }) {
    const full = M.months.filter((m) => m < M.now.slice(0, 7));
    const avg = (k) => (full.length ? sum(full, (m) => (M.byMonthCat[m] || {})[k] || 0) / full.length : 0);
    const P = paceFor(M, month);
    const days = Object.keys(M.byDay).filter((d) => d.slice(0, 7) === month);
    const under = days.length ? Array.from({ length: P.elapsed }, (_, i) => month + "-" + pad(i + 1)).filter((d) => (M.byDay[d] || 0) <= P.daily).length : 0;
    return html`<div className="or-panel">
      <section className="fin-card"><h3>Spending per month</h3><${MonthlyBars} M=${M} />
        <div className="fin-legend">${M.cats.map((c) => html`<span key=${c.key}><i className="fin-dot" style=${{ background: c.color }}></i>${c.label}</span>`)}</div></section>
      <div className="fin-toolbar"><${MonthPicker} value=${month} months=${M.months} onChange=${setMonth} /></div>
      <section className="fin-card"><h3>Running total vs pace<span className="fin-sp"></span><span className=${"fin-num " + (P.diff >= 0 ? "fin-pos" : "fin-neg")} style=${{ fontSize: 14 }}>${signed(P.cur ? P.diff : M.totalBudget - P.spent, 0)}</span></h3><${Cumulative} M=${M} month=${month} /></section>
      <section className="fin-card"><h3>Daily heatmap<span className="fin-sp"></span><span className="fin-cap">${P.elapsed ? under + " of " + P.elapsed + " days at or under " + fmt(P.daily, 0) : ""}</span></h3><${Heatmap} M=${M} month=${month} />
        <div className="fin-legend"><span><i className="fin-dot" style=${{ background: "var(--ok-soft)", outline: "1px solid var(--ok)" }}></i>$0</span><span><i className="fin-dot" style=${{ background: "var(--warn-soft)" }}></i>up to 2× daily target</span><span><i className="fin-dot" style=${{ background: "var(--danger-soft)", outline: "1px solid var(--danger)" }}></i>more than 2×</span></div></section>
      <section className="fin-card"><h3>Average month vs budget</h3><p className="fin-cap">Over ${full.length} full month${full.length === 1 ? "" : "s"} (${full.map((m) => monthName(m, true)).join(", ")})</p>
        <div className="fin-list">${M.cats.map((c) => { const a = avg(c.key); return html`<div key=${c.key} className="fin-li"><span className="fin-ico" style=${{ background: c.color + "2E" }}>${c.emoji}</span>
          <span className="fin-main"><span className="fin-t">${c.label}</span><${Bar} value=${a} max=${c.budget} /></span>
          <span className="fin-amt">${fmt(a, 0)}<br /><span className=${a > c.budget ? "fin-neg" : "fin-pos"} style=${{ fontSize: 11.5 }}>${a > c.budget ? fmt(a - c.budget, 0) + " over" : "on budget"}</span></span></div>`; })}</div></section>
    </div>`;
  }

  /* ---------- Accounts & debts ---------- */
  function AccountsView({ M, onSettings }) {
    const B = balances(M), A = M.meta.accounts || [];
    const loc = A.find((a) => a.type === "loan"), mtg = B.mtg, plan = M.ref.loan || {};
    const startYm = addMonths(M.now.slice(0, 7), 1);
    const [P, setP] = useState("0"), [S, setS] = useState(String(plan.staffPayment || 0)), [L, setL] = useState("0");
    const rate = loc ? loc.rate || plan.rate || 0 : 0, bal = loc ? loc.balance || 0 : 0;
    const base = useMemo(() => payoff(bal, rate, 0, plan.trainingEnd || M.now.slice(0, 7), Number(plan.staffPayment || 0), 0, startYm), [bal, rate]);
    const mine = useMemo(() => payoff(bal, rate, Number(P) || 0, plan.trainingEnd || M.now.slice(0, 7), Number(S) || 0, Number(L) || 0, startYm), [bal, rate, P, S, L]);
    const io = Math.round(bal * rate / 1200);
    const saved = base.interest - mine.interest, sooner = base.months - mine.months;
    const group = (t, title) => { const xs = A.filter((a) => a.type === t); if (!xs.length) return null;
      return html`<section className="fin-card"><h3>${title}<span className="fin-sp"></span><span className="fin-num" style=${{ fontSize: 14 }}>${fmt(sum(xs, (a) => a.balance || 0), 0)}</span></h3>
        <div className="fin-list">${xs.map((a) => html`<div key=${a.key} className="fin-li"><span className="fin-ico">${{ cash: "🏦", card: "💳", invest: "📈", loan: "🎓", mortgage: "🏠" }[a.type]}</span>
          <span className="fin-main"><span className="fin-t">${a.label}${a.stale ? html`<span className="fin-badge warn">stale</span>` : null}</span><span className="fin-s">${a.inst} ··${a.mask}${a.lastTx ? " · last activity " + shortDate(a.lastTx) : ""}${a.type === "card" && a.available != null ? " · " + fmt(a.available, 0) + " available" : ""}</span></span>
          <span className=${"fin-amt" + (a.type === "card" && a.balance < 0 ? " fin-pos" : "")}>${a.balance == null ? "—" : a.type === "card" && a.balance < 0 ? fmt(a.balance, 2) + " credit" : fmt(a.balance, 2)}</span></div>`)}</div></section>`; };
    return html`<div className="or-panel">
      <div className="fin-grid four">
        <div className="fin-card fin-tile"><p className="fin-lbl">Net worth</p><div className="fin-mid fin-num">${money(B.net, 0)}</div><p className="fin-cap">${B.home ? "incl. home share" : "excl. home & mortgage"}</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Cash</p><div className="fin-mid fin-num fin-pos">${fmt(B.cash, 0)}</div><p className="fin-cap">chequing accounts</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Invested</p><div className="fin-mid fin-num">${fmt(B.invest, 0)}</div><p className="fin-cap">RRSP, TFSA, FHSA</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Total owed</p><div className="fin-mid fin-num fin-neg">${fmt(B.owed, 0)}</div><p className="fin-cap">cards, line, your mortgage share</p></div>
      </div>
      ${group("cash", "Chequing")}${group("card", "Credit cards")}${group("invest", "Investments")}
      ${loc ? html`<section className="fin-card"><h3>🎓 ${loc.label}<span className="fin-sp"></span><span className="fin-num" style=${{ fontSize: 14 }}>${fmt(bal, 2)}</span></h3>
        <dl className="fin-kv"><dt>Rate</dt><dd>${rate}%${plan.rateNote ? " (" + plan.rateNote + ")" : ""}</dd><dt>Interest this month</dt><dd>${fmt(bal * rate / 1200, 2)}</dd><dt>Interest per day</dt><dd>${fmt(bal * rate / 36500, 2)}</dd></dl>
        <h3 style=${{ marginTop: 6 }}>Payoff calculator</h3>
        <div className="fin-calc">
          <label>Per month until ${monthName(plan.trainingEnd || M.now.slice(0, 7), true)} ${(plan.trainingEnd || M.now.slice(0, 7)).slice(0, 4)}<input className="input" inputMode="decimal" value=${P} onInput=${(e) => setP(e.target.value)} /></label>
          <label>Per month after (staff)<input className="input" inputMode="decimal" value=${S} onInput=${(e) => setS(e.target.value)} /></label>
          <label>One-time payment now<input className="input" inputMode="decimal" value=${L} onInput=${(e) => setL(e.target.value)} /></label></div>
        <div className="fin-seg">${[0, 250, 500, io, 1000].filter((v, i, a) => a.indexOf(v) === i).map((v) => html`<button key=${v} aria-pressed=${Number(P) === v} onClick=${() => setP(String(v))}>${v === io ? "Interest only" : v ? "$" + v + "/mo" : "Nothing in training"}</button>`)}</div>
        <div className="fin-res">
          <div><span className="fin-lbl">Paid off</span><b className="fin-mid">${mine.done ? monthName(mine.done) : "Never at this rate"}</b></div>
          <div><span className="fin-lbl">Total interest</span><b className="fin-mid fin-num">${fmt(mine.interest, 0)}</b></div>
          <div className=${saved > 1 ? "good" : ""}><span className="fin-lbl">vs paying nothing until staff</span><b className="fin-mid fin-num">${saved >= 0 ? fmt(saved, 0) + " saved" : fmt(-saved, 0) + " more"}</b><span className="fin-cap" style=${{ color: "inherit" }}>${sooner > 0 ? sooner + " months sooner" : sooner < 0 ? -sooner + " months later" : "same finish"}</span></div></div>
        <p className="fin-cap">Interest compounds monthly at ${rate}%. Baseline: interest capitalises until ${plan.trainingEnd}, then ${fmt(plan.staffPayment || 0, 0)}/month.</p>
      </section>` : null}
      ${mtg ? html`<section className="fin-card"><h3>🏠 Mortgage<span className="fin-sp"></span><button className="btn quiet sm" onClick=${onSettings}>Edit share</button></h3>
        <dl className="fin-kv"><dt>Balance (whole mortgage)</dt><dd>${fmt(mtg.balance, 2)}</dd><dt>Rate</dt><dd>${mtg.rate}%</dd><dt>Payment</dt><dd>${fmt(mtg.minPay, 2)}${mtg.nextDue ? " · due " + shortDate(mtg.nextDue) : ""}</dd>
          <dt>Your monthly share</dt><dd>${fmt(M.ref.mortgage ? M.ref.mortgage.share : 0, 0)} (${pct(B.share)})</dd><dt>Your share of the balance</dt><dd>${fmt(B.mtgShare, 0)}</dd>
          <dt>Interest this month (whole)</dt><dd>${fmt(mtg.balance * mtg.rate / 1200, 0)}</dd>${B.home ? html`<${React.Fragment}><dt>Your home equity</dt><dd>${money(B.home - B.mtgShare, 0)}</dd></${React.Fragment}>` : null}</dl>
        <p className="fin-cap">Your share is worked out from your ${fmt(M.ref.mortgage ? M.ref.mortgage.share : 0, 0)} of the ${fmt(mtg.minPay, 0)} payment. Change it, or add the home's value, in settings.</p></section>` : null}
    </div>`;
  }

  /* ---------- NSLSC student loan ---------- */
  function StudentLoanView({ M }) {
    const S = studentLoan(M);
    if (!S) return html`<div className="or-panel"><div className="fin-card fin-empty"><span className="fin-ico">🎓</span><span>No student loan details yet.</span></div></div>`;
    const L = S.L, longDate = (d) => shortDate(d) + ", " + d.slice(0, 4), loc = M.ref.loan || {};
    const histTotal = sum(S.history, (p) => p.a);
    const canadaLeft = Math.max(0, Math.round((Number(L.canadaOwing || 0) - (Number(L.balance) - S.balance)) * 100) / 100);
    return html`<div className="or-panel">
      <section className="fin-card fin-hero" aria-label="Student loan balance">
        <div className="fin-hero-row">
          <div><p className="fin-lbl">Amount left${S.estimated ? " · estimated" : ""}</p>
            <div className="fin-big fin-num">${fmt(S.balance, 2)}</div>
            <p className="fin-cap">${L.type} · ${L.lender} loan ${L.loanNumber} · ${L.status}</p></div>
          <${Ring} value=${S.pctPaid * 10} max=${10} size=${86} light label=${pct(S.pctPaid)} sub="paid" />
        </div>
        <${Bar} value=${S.paid} max=${S.original} thick />
        <div className="fin-sum"><span className="fin-cap">${fmt(S.paid, 2)} paid off since repayment started</span>
          <span className="fin-cap">of ${fmt(S.original, 2)} original</span></div>
      </section>
      ${S.estimated ? html`<div className="fin-flag warn"><span>⏳</span><div><b>Balance is estimated</b><span>${S.sched.length} scheduled payment${S.sched.length > 1 ? "s" : ""} since ${longDate(L.lastPayment)} ${S.sched.length > 1 ? "have" : "has"} come due, but only ${S.posted.length} NSLSC debit${S.posted.length === 1 ? "" : "s"} ${S.posted.length === 1 ? "shows" : "show"} in your bank data${S.cibcStale ? " (the CIBC connection needs reconnecting)" : ""}. The balance assumes the scheduled payments went through.</span></div></div>` : null}
      <div className="fin-grid four">
        <div className="fin-card fin-tile"><p className="fin-lbl">Next payment</p><div className="fin-mid fin-num">${S.next ? fmt(S.nextAmt, 2) : "—"}</div><p className="fin-cap">${S.next ? "due " + longDate(S.next) : "Loan paid off"}</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Projected payoff</p><div className="fin-mid">${S.payoffDate ? monthName(S.payoffDate.slice(0, 7)) : "Paid off"}</div><p className="fin-cap">${S.left ? S.left + " payment" + (S.left > 1 ? "s" : "") + " left" + (S.payoffDate ? " · last on " + shortDate(S.payoffDate) : "") : ""}</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Interest rate</p><div className="fin-mid fin-num">${L.canadaRate}%</div><p className="fin-cap">${fmt(L.dailyInterest || 0, 2)} interest per day</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Payment</p><div className="fin-mid fin-num">${fmt(S.pay, 2)}</div><p className="fin-cap">${L.frequency} · ${L.method}</p></div>
      </div>
      <section className="fin-card"><h3>🎓 Loan details<span className="fin-sp"></span><span className="fin-badge ok">${L.status}</span></h3>
        <dl className="fin-kv">
          <dt>Amount owing${S.estimated ? " (estimated)" : ""}</dt><dd>${fmt(S.balance, 2)}</dd>
          <dt>Canada Student Loan portion</dt><dd>${fmt(canadaLeft, 2)} at ${L.canadaRate}%</dd>
          <dt>Ontario portion</dt><dd>${fmt(L.ontarioOwing || 0, 2)}</dd>${Number(L.ontarioOwing || 0) === 0 && L.ontarioRate != null ? html`<${React.Fragment}><dt></dt><dd className="fin-mut" style=${{ fontSize: 12 }}>Ontario rate ${L.ontarioRate}%, not applicable</dd></${React.Fragment}>` : null}
          <dt>Original repayment amount</dt><dd>${fmt(S.original, 2)}</dd>
          <dt>Repayment started</dt><dd>${longDate(L.repayStart)}</dd>
          <dt>Paid from</dt><dd>${L.acctLabel}</dd>
          <dt>Last payment on NSLSC record</dt><dd>${fmt(S.pay, 2)} · ${longDate(L.lastPayment)}</dd>
          <dt>NSLSC estimate</dt><dd>${L.remainingMonthsNslsc} months left (as of ${shortDate(L.asOf)})</dd>
          ${S.left && Math.abs(S.finalPay - S.pay) > 0.005 ? html`<${React.Fragment}><dt>Final payment</dt><dd>${fmt(S.finalPay, 2)}</dd></${React.Fragment}>` : null}
        </dl>
        <p className="fin-cap">NSLSC figures are from your loan page, correct as of ${longDate(L.asOf)}. After that, the balance drops by ${fmt(S.pay, 2)} for each NSLSC debit that posts.</p>
      </section>
      <div className="fin-flag info"><span>💡</span><div><b>This loan is interest-free</b><span>It charges ${L.canadaRate}% interest, so extra money does more on the Scotia student line${loc.rate ? ", which charges " + loc.rate + "%" : ""}. Keep paying this one at ${fmt(S.pay, 2)}/month and put spare payments toward the student line first.</span></div></div>
      <section className="fin-card"><h3>Payment history<span className="fin-sp"></span><span className="fin-num" style=${{ fontSize: 14 }}>${S.history.length} payments · ${fmt(histTotal, 2)}</span></h3>
        <div className="fin-list">${S.history.map((p) => html`<div key=${p.id || p.d} className="fin-li"><span className="fin-ico">🎓</span>
          <span className="fin-main"><span className="fin-t">NSLSC pre-authorized debit</span><span className="fin-s">${dayLabel(p.d)}, ${p.d.slice(0, 4)} · ${L.acctLabel}</span></span>
          <span className="fin-amt">${fmt(p.a, 2)}</span></div>`)}
          ${!S.history.length ? html`<p className="fin-cap">No NSLSC debits found in your bank data yet.</p>` : null}</div>
        <p className="fin-cap">Every "PREAUTHORIZED DEBIT NSLSC" from your CIBC history. Payments come out at month end or on the 1st, so some months show two and others none.</p>
      </section>
    </div>`;
  }

  /* ---------- Bills & subscriptions ---------- */
  function BillsView({ M, onToggleCancel }) {
    const bills = M.meta.bills || [], cancelled = M.billsPrefs.cancelled || {};
    const mand = bills.filter((b) => b.kind === "mandatory"), subs = bills.filter((b) => b.kind === "subscription").sort((a, b) => b.monthly - a.monthly);
    const mandSum = sum(mand, (b) => b.monthly), subsAll = sum(subs, (b) => b.monthly), subsLive = sum(subs.filter((b) => !cancelled[b.id]), (b) => b.monthly);
    const savedC = subsAll - subsLive, upAll = upcoming(M, 35);
    const [allUp, setAllUp] = useState(false);
    const up = allUp ? upAll : upAll.slice(0, 8);
    const row = (b) => { const n = nextDate(b, M.now), off = cancelled[b.id];
      return html`<div key=${b.id} className="fin-li"><span className="fin-ico">${b.kind === "mandatory" ? "🧾" : b.cancel ? "✂️" : "🔁"}</span>
        <span className="fin-main"><span className=${"fin-t" + (off ? " fin-x" : "")}>${b.name}${b.cancel && !off ? html`<span className="fin-badge acc">cancel?</span>` : null}${off ? html`<span className="fin-badge ok">cancelling</span>` : null}</span>
          <span className="fin-s">${b.every === 12 ? "Yearly " + fmt(b.amount, 2) : b.every === 6 ? "Every 6 months " + fmt(b.amount, 2) : "Monthly"}${n && !off ? " · next ~" + shortDate(n) : ""}${b.acct ? " · " + b.acct : ""}</span>
          ${b.cancel && !off ? html`<span className="fin-s" style=${{ whiteSpace: "normal", color: "var(--accent-text)" }}>${b.cancel}</span>` : null}</span>
        <span style=${{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}><span className="fin-amt">${fmt(b.monthly, 2)}<span className="fin-mut" style=${{ fontSize: 11 }}>/mo</span></span>
          ${b.kind === "subscription" ? html`<button className="btn quiet sm" style=${{ padding: "2px 8px" }} onClick=${() => onToggleCancel(b.id, !off)}>${off ? "Keep" : "Plan to cancel"}</button>` : null}</span></div>`; };
    return html`<div className="or-panel">
      <div className="fin-grid four">
        <div className="fin-card fin-tile"><p className="fin-lbl">Mandatory</p><div className="fin-mid fin-num">${fmt(mandSum, 0)}</div><p className="fin-cap">per month</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Subscriptions</p><div className="fin-mid fin-num">${fmt(subsLive, 0)}</div><p className="fin-cap">per month (yearly ÷ 12)</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Left after both</p><div className=${"fin-mid fin-num " + (M.income - mandSum - subsLive >= 0 ? "fin-pos" : "fin-neg")}>${money(M.income - mandSum - subsLive, 0)}</div><p className="fin-cap">of ${fmt(M.income, 0)} take-home</p></div>
        <div className="fin-card fin-tile"><p className="fin-lbl">Cancelling saves</p><div className="fin-mid fin-num fin-pos">${fmt(savedC, 0)}</div><p className="fin-cap">${savedC ? "per month, " + fmt(savedC * 12, 0) + " a year" : "mark subscriptions below"}</p></div>
      </div>
      <section className="fin-card"><h3>Next 5 weeks</h3>
        <div className="fin-list">${up.length ? up.map((u, i) => html`<div key=${i} className="fin-up"><div className="fin-date"><b>${u.d.slice(8, 10)}</b><small>${monthName(u.d.slice(0, 7), true)}</small></div>
          <div style=${{ minWidth: 0 }}><div style=${{ fontWeight: 500, fontSize: 14.5 }}>${u.name}${u.cancel ? html`<span className="fin-badge acc">cancel?</span>` : null}</div><div className="fin-mut" style=${{ fontSize: 12.5 }}>${dayLabel(u.d)} · in ${daysBetween(M.now, u.d)} days${u.kind !== "debt" ? " · estimated from the last charge" : ""}</div></div>
          <span className="fin-amt fin-num">${u.amount != null ? fmt(u.amount, 2) : ""}</span></div>`) : html`<p className="fin-cap">Nothing expected.</p>`}</div>
        ${upAll.length > 8 ? html`<button className="btn quiet sm fin-more" onClick=${() => setAllUp(!allUp)}>${allUp ? "Show fewer" : "Show all " + upAll.length + " (" + fmt(sum(upAll, (u) => u.amount || 0), 0) + ")"}</button>` : null}</section>
      <section className="fin-card"><h3>Mandatory<span className="fin-sp"></span><span className="fin-num" style=${{ fontSize: 14 }}>${fmt(mandSum, 2)}/mo</span></h3><div className="fin-list">${mand.sort((a, b) => b.monthly - a.monthly).map(row)}</div></section>
      <section className="fin-card"><h3>Subscriptions<span className="fin-sp"></span><span className="fin-num" style=${{ fontSize: 14 }}>${fmt(subsLive, 2)}/mo</span></h3><div className="fin-list">${subs.map(row)}</div>
        <p className="fin-cap">"Plan to cancel" only changes this tracker; cancel with the service itself.</p></section>
    </div>`;
  }

  /* ---------- Goals & sinking funds ---------- */
  function goalsOf(M) {
    const docs = M.goalsDocs || {}, out = [];
    (M.ref.goals || []).forEach((g) => { const d = docs[g.id]; if (d && d.deleted) return; out.push(Object.assign({}, g, d || {}, { id: g.id })); });
    Object.keys(docs).forEach((id) => { if (!out.some((g) => g.id === id) && docs[id] && !docs[id].deleted) out.push(Object.assign({ id }, docs[id])); });
    return out;
  }
  function GoalsView({ M, onEdit, onAddMoney }) {
    const goals = goalsOf(M);
    return html`<div className="or-panel">
      <div className="fin-toolbar"><p className="fin-cap" style=${{ flex: 1 }}>Set money aside for things coming up. Tap “Add money” whenever you move some into savings.</p><button className="btn primary" onClick=${() => onEdit({ id: uid(), name: "", emoji: "🎯", target: "", saved: 0, due: "", note: "", isNew: true })}>${I.plus()}<span>New goal</span></button></div>
      ${goals.map((g) => { const t = Number(g.target) || 0, s = Number(g.saved) || 0, f = t ? s / t : 0;
        const ml = g.due ? Math.max(1, (parse(g.due).getFullYear() - parse(M.now).getFullYear()) * 12 + parse(g.due).getMonth() - parse(M.now).getMonth()) : null;
        const need = ml ? Math.max(0, t - s) / ml : null, dl = g.due ? daysBetween(M.now, g.due) : null;
        return html`<section key=${g.id} className="fin-card"><div className="fin-goal">
          <${Ring} value=${f * 10} max=${10} size=${78} tone=${f >= 1 ? "ok" : dl != null && dl < 30 && f < 0.8 ? "warn" : "ok"} label=${pct(Math.min(f, 9.99))} />
          <div style=${{ minWidth: 0 }}><h3>${g.emoji || "🎯"} ${g.name}</h3>
            <div className="fin-num" style=${{ fontSize: 15, marginTop: 4 }}>${fmt(s, 0)} <span className="fin-mut">of ${fmt(t, 0)}</span></div>
            <p className="fin-cap">${g.due ? (dl >= 0 ? dl + " days left · by " + shortDate(g.due) + " " + g.due.slice(0, 4) : "Due date passed") : "No date"}${need ? " · " + fmt(need, 0) + "/month to get there" : ""}</p>
            ${g.note ? html`<p className="fin-cap">${g.note}</p>` : null}</div>
          <div className="fin-acts"><button className="btn ghost sm" onClick=${() => onAddMoney(g)}>+ Add money</button><button className="btn quiet sm" onClick=${() => onEdit(g)}>Edit</button></div></div>
          <${Bar} value=${s} max=${t} /></section>`; })}
      ${!goals.length ? html`<div className="fin-empty"><span className="fin-ico">🎯</span><span>No goals yet.</span></div>` : null}
    </div>`;
  }
  function GoalDialog({ g, onSave, onDelete, onClose }) {
    const [v, setV] = useState({ name: g.name || "", emoji: g.emoji || "🎯", target: String(g.target || ""), saved: String(g.saved || 0), due: g.due || "", note: g.note || "" });
    const set = (k) => (e) => setV(Object.assign({}, v, { [k]: e.target.value }));
    return html`<${Dialog} title=${g.isNew ? "New goal" : "Edit goal"} onClose=${onClose}>
      <div className="fin-form"><div className="fin-2" style=${{ gridTemplateColumns: "70px 1fr" }}><label className="field"><span className="field-label">Icon</span><input className="input" value=${v.emoji} onChange=${set("emoji")} maxLength="4" /></label>
        <label className="field"><span className="field-label">Name</span><input className="input" value=${v.name} onChange=${set("name")} placeholder="e.g. New skis" /></label></div>
        <div className="fin-2"><label className="field"><span className="field-label">Target ($)</span><input className="input" inputMode="decimal" value=${v.target} onChange=${set("target")} /></label>
          <label className="field"><span className="field-label">Saved so far ($)</span><input className="input" inputMode="decimal" value=${v.saved} onChange=${set("saved")} /></label></div>
        <label className="field"><span className="field-label">Target date</span><input className="input" type="date" value=${v.due} onChange=${set("due")} /></label>
        <label className="field"><span className="field-label">Note</span><input className="input" value=${v.note} onChange=${set("note")} /></label></div>
      <div style=${{ display: "flex", justifyContent: "space-between", gap: 8 }}>${!g.isNew ? html`<button className="btn danger" onClick=${() => onDelete(g)}>Delete</button>` : html`<span></span>`}
        <button className="btn primary" disabled=${!v.name.trim()} onClick=${() => onSave(g, { name: v.name.trim().slice(0, 60), emoji: v.emoji.slice(0, 4), target: Number(v.target) || 0, saved: Number(v.saved) || 0, due: v.due || "", note: v.note.slice(0, 200), at: Date.now() })}>Save</button></div>
    </${Dialog}>`;
  }
  function MoneyDialog({ g, onSave, onClose }) {
    const [a, setA] = useState("");
    return html`<${Dialog} title=${"Add to " + g.name} onClose=${onClose}>
      <label className="field"><span className="field-label">Amount ($), negative to take some out</span><input className="input" inputMode="decimal" value=${a} onChange=${(e) => setA(e.target.value)} autoFocus /></label>
      <div className="fin-seg">${[25, 50, 100, 250, 500].map((v) => html`<button key=${v} onClick=${() => setA(String(v))} aria-pressed=${a === String(v)}>$${v}</button>`)}</div>
      <div style=${{ display: "flex", justifyContent: "flex-end" }}><button className="btn primary" disabled=${!Number(a)} onClick=${() => onSave(g, Number(a))}>Save</button></div>
    </${Dialog}>`;
  }
  function SettingsDialog({ M, onSave, onClose }) {
    const s = M.settings, B = balances(M);
    const [v, setV] = useState({ income: s.income != null ? String(s.income) : "", homeValue: s.homeValue ? String(s.homeValue) : "", mortgageShare: s.mortgageShare != null ? String(s.mortgageShare) : "" });
    const set = (k) => (e) => setV(Object.assign({}, v, { [k]: e.target.value }));
    return html`<${Dialog} title="Finance settings" onClose=${onClose}>
      <div className="fin-form">
        <label className="field"><span className="field-label">Monthly take-home pay <span className="opt">(blank = ${fmt(M.ref.income || 0, 2)})</span></span><input className="input" inputMode="decimal" value=${v.income} onChange=${set("income")} /></label>
        <label className="field"><span className="field-label">Home value <span className="opt">(optional, adds your home equity to net worth)</span></span><input className="input" inputMode="decimal" value=${v.homeValue} onChange=${set("homeValue")} /></label>
        <label className="field"><span className="field-label">Your share of the home and mortgage (%) <span className="opt">(blank = ${pct(B.share)}, from your payment share)</span></span><input className="input" inputMode="decimal" value=${v.mortgageShare} onChange=${set("mortgageShare")} /></label>
      </div>
      <p className="fin-cap">Data comes from your bank feed, refreshed daily. Last refresh ${M.meta.generatedAt ? new Date(M.meta.generatedAt).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "unknown"}.</p>
      <div style=${{ display: "flex", justifyContent: "flex-end" }}><button className="btn primary" onClick=${() => onSave({ income: v.income === "" ? null : Number(v.income), homeValue: v.homeValue === "" ? null : Number(v.homeValue), mortgageShare: v.mortgageShare === "" ? null : Number(v.mortgageShare), at: Date.now() })}>Save</button></div>
    </${Dialog}>`;
  }

  /* ---------- the section ---------- */
  const VIEWS = [["overview", "Overview"], ["budget", "Budget"], ["tx", "Transactions"], ["trends", "Trends"], ["accounts", "Accounts"], ["loan", "Student Loan"], ["bills", "Bills"], ["goals", "Goals"]];
  function FinanceSection({ active }) {
    const store = useFinanceStore();
    const [now, setNow] = useState(today());
    useEffect(() => { const t = setInterval(() => setNow(today()), 60000); return () => clearInterval(t); }, []);
    const M = useMemo(() => buildModel(store, now), [store.snap, store.user, store.overrides, store.manual, store.goals, now]);
    const [view, setView] = useState(() => { try { const v = localStorage.getItem(LS_VIEW); return VIEWS.some((x) => x[0] === v) ? v : "overview"; } catch (e) { return "overview"; } });
    const [blur, setBlur] = useState(() => { try { return localStorage.getItem(LS_BLUR) === "1"; } catch (e) { return false; } });
    const [month, setMonth] = useState(now.slice(0, 7));
    const [filter, setFilter] = useState({});
    const [dlg, setDlg] = useState(null);
    const [toast, setToast] = useState("");
    const tt = useRef(null);
    const say = (m) => { setToast(m); clearTimeout(tt.current); tt.current = setTimeout(() => setToast(""), 2600); };
    const go = (v) => { setView(v); try { localStorage.setItem(LS_VIEW, v); } catch (e) {} window.scrollTo(0, 0); };
    const toggleBlur = () => { const b = !blur; setBlur(b); try { localStorage.setItem(LS_BLUR, b ? "1" : "0"); } catch (e) {} };
    const fail = (e) => say("Couldn't save: " + ((e && e.message) || e));

    const head = html`<header className="top"><div className="top-text"><p className="eyebrow">Money · private to you</p><h1>Finance</h1>
        <p className="sub">${M ? "Bank data through " + (M.lastData ? shortDate(M.lastData) : "—") + " · refreshed " + (M.meta.generatedAt ? new Date(M.meta.generatedAt).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—") : "Your budget, spending and accounts"}</p></div>
      <div className="top-actions">
        <button className="btn ghost" onClick=${toggleBlur} aria-pressed=${blur} title=${blur ? "Show amounts" : "Hide amounts"}>${blur ? I.eyeOff() : I.eye()}<span className="hide-sm">${blur ? "Show" : "Hide"}</span></button>
        <button className="btn ghost" onClick=${() => M && setDlg({ type: "settings" })} disabled=${!M} aria-label="Finance settings">${I.gear()}<span className="hide-sm">Settings</span></button>
        <button className="btn primary" onClick=${() => M && setDlg({ type: "add" })} disabled=${!M}>${I.plus()}<span>Add</span></button></div></header>`;

    if (!M) return html`<div className="fin"><div className="wrap">${head}<div className="fin-card fin-empty"><span className="fin-ico">💸</span><b>Waiting for your finance data</b>
      <span>It syncs privately from your Google Drive with your Life Tracker key. If this is a new device, give it a moment after connecting.</span></div></div></div>`;

    const openTx = (t) => setDlg({ type: "tx", t });
    let body;
    if (view === "budget") body = html`<${BudgetView} M=${M} month=${month} setMonth=${setMonth} onEdit=${() => setDlg({ type: "budget" })} go=${go} setFilter=${(f) => setFilter(Object.assign({ kind: "spend", acct: "all" }, f))} />`;
    else if (view === "tx") body = html`<${TxView} M=${M} filter=${filter} setFilter=${setFilter} openTx=${openTx} onAdd=${() => setDlg({ type: "add" })} />`;
    else if (view === "trends") body = html`<${TrendsView} M=${M} month=${month} setMonth=${setMonth} />`;
    else if (view === "accounts") body = html`<${AccountsView} M=${M} onSettings=${() => setDlg({ type: "settings" })} />`;
    else if (view === "loan") body = html`<${StudentLoanView} M=${M} />`;
    else if (view === "bills") body = html`<${BillsView} M=${M} onToggleCancel=${(id, on) => { const c = Object.assign({}, M.billsPrefs.cancelled || {}); if (on) c[id] = true; else delete c[id]; store.save("user", "bills", Object.assign({}, M.billsPrefs, { cancelled: c, at: Date.now() })).then(() => say(on ? "Marked to cancel" : "Kept"), fail); }} />`;
    else if (view === "goals") body = html`<${GoalsView} M=${M} onEdit=${(g) => setDlg({ type: "goal", g })} onAddMoney=${(g) => setDlg({ type: "money", g })} />`;
    else body = html`<${Overview} M=${M} go=${go} openTx=${openTx} />`;

    const close = () => setDlg(null);
    const goalSave = (g, data) => { const base = Object.assign({}, g); delete base.isNew; return store.save("goals", g.id, Object.assign(base, data)).then(() => { close(); say("Saved " + (data.name || g.name)); }, fail); };
    return html`<div className=${"fin" + (blur ? " fin-blur" : "")}><div className="wrap">
      ${head}
      <div className="dtabs fin-tabs" role="tablist" aria-label="Finance views">${VIEWS.map(([k, l]) => html`<button key=${k} role="tab" className="dtab" aria-selected=${view === k} onClick=${() => go(k)}>${l}</button>`)}</div>
      ${body}
      <footer><span>Private finance data · synced through your Google Drive · not in the public app code</span></footer>
    </div>
    ${dlg && dlg.type === "tx" ? html`<${TxDialog} M=${M} t=${dlg.t} onClose=${close}
        onDelete=${(t) => store.remove("manual", t.mid).then(() => { close(); say("Deleted"); }, fail)}
        onSave=${(t, data) => (t.manual ? store.save("manual", t.mid, Object.assign({ createdAt: Date.now() }, data)) : data ? store.save("overrides", t.id, data) : store.remove("overrides", t.id)).then(() => { close(); say("Saved"); }, fail)} />` : null}
    ${dlg && dlg.type === "add" ? html`<${AddDialog} M=${M} onClose=${close} onSave=${(d) => store.save("manual", uid(), d).then(() => { close(); say("Added " + d.n); }, fail)} />` : null}
    ${dlg && dlg.type === "budget" ? html`<${BudgetDialog} M=${M} onClose=${close} onSave=${(cats) => (cats ? store.save("user", "budget", { cats, at: Date.now() }) : store.remove("user", "budget")).then(() => { close(); say("Budgets saved"); }, fail)} />` : null}
    ${dlg && dlg.type === "settings" ? html`<${SettingsDialog} M=${M} onClose=${close} onSave=${(s) => store.save("user", "settings", s).then(() => { close(); say("Settings saved"); }, fail)} />` : null}
    ${dlg && dlg.type === "goal" ? html`<${GoalDialog} g=${dlg.g} onClose=${close} onSave=${goalSave} onDelete=${(g) => ((M.ref.goals || []).some((x) => x.id === g.id) ? store.save("goals", g.id, { deleted: true }) : store.remove("goals", g.id)).then(() => { close(); say("Deleted"); }, fail)} />` : null}
    ${dlg && dlg.type === "money" ? html`<${MoneyDialog} g=${dlg.g} onClose=${close} onSave=${(g, a) => goalSave(g, { saved: Math.round(((Number(g.saved) || 0) + a) * 100) / 100, at: Date.now() })} />` : null}
    ${toast ? html`<div className="fin-toast" role="status">${toast}</div>` : null}
    </div>`;
  }

  window.FinanceSection = FinanceSection;
})();
