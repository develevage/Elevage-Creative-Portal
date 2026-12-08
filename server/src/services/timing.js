/*
 * Task timeframe tracking.
 *
 * Every task keeps a list of work sessions: { start, end, by }. A session opens
 * when someone marks the task in progress (or resumes it) and closes when they
 * pause it or submit the deliverable. From that list we can answer, for any task:
 *
 *   · when the clock first started          → firstStartedAt
 *   · how long it waited before it started  → waitToStart  (assigned → first start)
 *   · how long it has actually been worked  → activeMs     (sum of sessions)
 *   · how long from first start to delivery → runMs
 *   · the whole journey, raise → close      → turnaroundMs
 */

export const MINUTE = 60000;
export const HOUR = 3600000;
export const DAY = 86400000;

const ms = (a, b) => (a && b ? Math.max(0, new Date(b) - new Date(a)) : null);
const openSessionOf = (t) => (t.sessions || []).find((s) => s.start && !s.end);

/** Open a new work session (start / resume). Does nothing if one is already running. */
export function openSession(task, user) {
  if (openSessionOf(task)) return;
  task.sessions = task.sessions || [];
  task.sessions.push({ start: new Date(), by: user?._id || user || null });
  if (!task.firstStartedAt) task.firstStartedAt = task.sessions.at(-1).start;
  task.startedAt = task.sessions.at(-1).start;
}

/** Close the running session, if any, and bank the time on activeMs. */
export function closeSession(task, at = new Date()) {
  const open = openSessionOf(task);
  if (!open) return 0;
  open.end = at;
  const spent = Math.max(0, new Date(at) - new Date(open.start));
  task.activeMs = (task.activeMs || 0) + spent;
  return spent;
}

/** Banked time plus whatever the running session has clocked up so far. */
export function liveActiveMs(task, now = Date.now()) {
  const open = openSessionOf(task);
  return (task.activeMs || 0) + (open ? Math.max(0, now - new Date(open.start)) : 0);
}

/**
 * Everything the UI needs to show the timeframe of one task.
 * Safe on both Mongoose documents and lean objects.
 */
export function timingOf(task, now = Date.now()) {
  if (!task) return null;
  const open = openSessionOf(task);
  const running = Boolean(open);
  const finishedAt = task.submittedAt || task.closedAt || null;

  const active = liveActiveMs(task, now);
  const firstStarted = task.firstStartedAt || task.startedAt || null;
  // Wall-clock span from the first start to delivery (or to right now)
  const span = firstStarted ? Math.max(0, (finishedAt ? new Date(finishedAt) : now) - new Date(firstStarted)) : null;

  return {
    running,
    runningSince: open ? open.start : null,          // the browser ticks from here
    // activeMs is the total at the moment of this response, so server-side
    // averages are right. bankedMs excludes the running session, so the
    // browser can tick from runningSince without counting it twice.
    bankedMs: task.activeMs || 0,
    startedAt: firstStarted,
    lastResumedAt: task.sessions?.length ? task.sessions.at(-1).start : null,
    createdAt: task.createdAt || null,
    assignedAt: task.assignedAt || null,
    submittedAt: task.submittedAt || null,
    closedAt: task.closedAt || null,

    waitToAssignMs: ms(task.createdAt, task.assignedAt),                // raised → someone got it
    waitToStartMs: ms(task.assignedAt || task.createdAt, firstStarted), // got it → began work
    activeMs: active,                                                   // hands-on time
    pausedMs: span === null ? null : Math.max(0, span - active),        // idle inside the run
    runMs: span,                                                        // first start → delivery
    turnaroundMs: ms(task.createdAt, task.submittedAt || task.closedAt),
    reviewMs: ms(task.submittedAt, task.closedAt),
    sessionCount: (task.sessions || []).filter((s) => s.start).length,

    // Against the deadline: negative means delivered early
    deadline: task.deadline || null,
    overBy: task.deadline && finishedAt ? new Date(finishedAt) - new Date(task.deadline) : null,
    lateNow: Boolean(task.deadline && !finishedAt && now > new Date(task.deadline)),
  };
}

/** Attach `timing` to a list, in place. */
export function annotateTiming(list = []) {
  const now = Date.now();
  list.forEach((t) => { t.timing = timingOf(t, now); });
  return list;
}

/* ---------- formatting ---------- */
export function fmtDuration(value, { short = false } = {}) {
  if (value === null || value === undefined) return '—';
  const total = Math.max(0, Math.round(value / MINUTE));
  if (total < 1) return short ? '<1m' : 'under a minute';
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  const bits = [];
  if (d) bits.push(`${d}d`);
  if (h) bits.push(`${h}h`);
  if (m && !d) bits.push(`${m}m`);
  return bits.join(' ') || '0m';
}

/** Average of the non-null numbers in a list. */
export const avgMs = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
  return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
};