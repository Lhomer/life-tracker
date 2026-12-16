/* Life Tracker trip sections.
 * A trip is its own document (name, start, end, task ids). It is not stored on the task.
 * Task saves rewrite a fixed field set and drop anything else, so a tag on a task would not survive an edit.
 * Documents live at lt-prefs/trips/<id>, which the sync layer already stores in the prefs dataset.
 * Ending a trip deletes only that document. Task title, tier, due date, notes, details and done state stay as they are.
 * Works in the browser (window.TripEngine) and in Node tests (module.exports). */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TripEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var COLLECTION = "lt-prefs/trips";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

  function isoOrNull(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    var y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
    var dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return v;
  }

  function clean(raw) {
    if (!raw || typeof raw !== "object") return null;
    var id = String(raw.id || "").trim();
    var name = String(raw.name || "").trim().slice(0, 200);
    var start = isoOrNull(raw.start);
    var end = isoOrNull(raw.end);
    if (!ID_RE.test(id) || !name || !start || !end || start > end) return null;
    var taskIds = [];
    var seen = {};
    var src = Array.isArray(raw.taskIds) ? raw.taskIds : [];
    for (var i = 0; i < src.length && taskIds.length < 500; i++) {
      var s = String(src[i] == null ? "" : src[i]).trim();
      if (!ID_RE.test(s) || seen[s]) continue;
      seen[s] = true;
      taskIds.push(s);
    }
    return {
      id: id,
      name: name,
      start: start,
      end: end,
      taskIds: taskIds,
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Date.now(),
    };
  }

  function shortDate(iso) {
    var m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
    return MONTHS[m - 1] + " " + d;
  }

  function heading(trip) {
    return "Before " + trip.name + " (" + shortDate(trip.start) + " to " + shortDate(trip.end) + ")";
  }

  /* upcoming: before the start date. away: start through end, inclusive. ended: the day after end. */
  function phase(trip, today) {
    if (!trip || !isoOrNull(today) || trip.start > trip.end) return "invalid";
    if (today < trip.start) return "upcoming";
    if (today > trip.end) return "ended";
    return "away";
  }

  function isActive(trip, today) {
    var p = phase(trip, today);
    return p === "upcoming" || p === "away";
  }

  function withTask(trip, taskId, add) {
    var ids = trip.taskIds.slice();
    var i = ids.indexOf(taskId);
    if (add) { if (i < 0) ids.push(taskId); }
    else if (i >= 0) ids.splice(i, 1);
    return Object.assign({}, trip, { taskIds: ids });
  }

  function newId() {
    return "trip" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function stored(trip) {
    return {
      name: trip.name,
      start: trip.start,
      end: trip.end,
      taskIds: trip.taskIds.slice(),
      createdAt: trip.createdAt,
      updatedAt: trip.updatedAt,
    };
  }

  return {
    COLLECTION: COLLECTION,
    clean: clean,
    shortDate: shortDate,
    heading: heading,
    phase: phase,
    isActive: isActive,
    withTask: withTask,
    newId: newId,
    stored: stored,
  };
});
