const DAY = 86400000;

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
export const toInputDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

export const ago = (d) => {
  if (!d) return '';
  const s = Math.floor((Date.now() - new Date(d)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(d);
};

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

export function dueInfo(due, closed) {
  if (!due) return null;
  if (closed) return { text: `Due ${fmtDate(due)}`, late: false };
  const diff = Math.round((startOfDay(due) - startOfDay(Date.now())) / DAY);
  if (diff < 0) return { text: `${-diff}d overdue`, late: true };
  if (diff === 0) return { text: 'Due today', late: true };
  if (diff === 1) return { text: 'Due tomorrow', late: false };
  return { text: `Due in ${diff}d`, late: false };
}

export const initials = (name = '') =>
  name.replace(/\(.*\)/, '').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');

export const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);
export const ACTIVE_TASK = ['open', 'assigned', 'in_progress'];

/* permissions (mirror of the server) */
// Directors (CEOs) have exactly the same powers as admins
export const isAdmin = (u) => Boolean(u && ['admin', 'director'].includes(u.role));
export const isManager = (u) => Boolean(u && (isAdmin(u) || u.role === 'coordinator'));
export const canRaise = (u, meta) => u && (isManager(u) || (u.role === 'staff' && Boolean(meta?.DEPARTMENTS?.[u.department]?.raises)));
export const isWorker = (u, meta) => u && u.role === 'staff' && Boolean(meta?.DEPARTMENTS?.[u.department]?.works);

export function downloadCsv(filename, rows) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
/* requirement life cycle (v5) */
export const OPEN_REQUIREMENT = ['new', 'approved', 'assigned', 'in_progress', 'update_needed'];
export const FULFILLED_REQUIREMENT = ['fulfilled'];
export const ACTIVE_TASKS = ['open', 'assigned', 'in_progress', 'paused'];
// gray new · blue approved · yellow ongoing · green fulfilled · orange update needed · blue-flag completed
export const reqFlag = (status) => {
  if (status === 'fulfilled') return 'green';
  if (status === 'update_needed') return 'orange';
  if (status === 'task_completed') return 'blue';
  if (['assigned', 'in_progress'].includes(status)) return 'yellow';
  if (status === 'cancelled') return null;
  return 'grey';
};
export const isVendor = (u) => u?.role === 'vendor';
// Mark usage, rate performance, request an update: raiser, raiser's department, marketing, managers
export const canMarkUsage = (r, u) =>
  isManager(u) || (r.raisedBy?._id || r.raisedBy) === u._id
  || (u.role === 'staff' && u.department && (u.department === r.department || u.department === 'marketing'));
export const canUpdateUsage = canMarkUsage;
export const taskLabel = (t, meta) => (t.sourcing === 'outsourced' ? meta.OUTSOURCE_STATUS?.[t.status] : meta.TASK_STATUS?.[t.status]) || t.status;
export const daysLeft = (d) => (d ? Math.ceil((new Date(d).setHours(23, 59, 59) - Date.now()) / 86400000) : null);
export const money = (n) => (n || n === 0 ? `₹${Number(n).toLocaleString('en-IN')}` : '—');
/* ================= v6: task timeframe helpers =================
 * The server sends `timing` on every task. These format it. Durations are
 * milliseconds; a null means "that moment hasn't happened yet".
 */
export const MINUTE = 60000;
export const HOUR = 3600000;

/** 2d 4h · 3h 20m · 45m · <1m. `long` spells it out for prose. */
export function fmtDuration(value, { long = false, empty = '—' } = {}) {
  if (value === null || value === undefined || Number.isNaN(value)) return empty;
  const total = Math.max(0, Math.round(value / MINUTE));
  if (total < 1) return long ? 'under a minute' : '<1m';
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  const bits = [];
  if (d) bits.push(`${d}d`);
  if (h) bits.push(`${h}h`);
  if (m && !d) bits.push(`${m}m`); // once we're into days, minutes are noise
  return bits.join(' ') || '0m';
}

/** Ticking form for a live timer: 1:04:09 under a day, else 2d 4:09. */
export function fmtClock(value) {
  if (value === null || value === undefined) return '0:00';
  const s = Math.max(0, Math.floor(value / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (d) return `${d}d ${h}:${pad(m)}`;
  if (h) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${m}:${pad(sec)}`;
}

/** Full timestamp with the time of day — the "when did this start" answer. */
export const fmtMoment = (d) => (d
  ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit' })
  : '—');

/** Same, without the year — for tables, where the year is just noise. */
export const fmtMomentShort = (d) => (d
  ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  : '—');

/*
 * Hands-on time, ticking.
 *
 * `activeMs` from the server is the total as it stood when the response was
 * built; `bankedMs` leaves out the session that is still running. While a task
 * is running we count up from `runningSince` on top of the banked time, so the
 * clock stays live without re-fetching — and without counting that session
 * twice, which adding it to activeMs would do.
 */
export const liveActive = (timing, now = Date.now()) => {
  if (!timing) return null;
  // Never started → no hands-on figure at all, so the cell reads "—" and not "<1m".
  if (!timing.startedAt && !timing.running) return null;
  if (!timing.running || !timing.runningSince) return timing.activeMs || 0;
  const banked = timing.bankedMs ?? 0;
  return banked + Math.max(0, now - new Date(timing.runningSince));
};

/** One word for where a task is on the clock, used to colour the timer chips. */
export function timeState(t) {
  const tm = t?.timing;
  if (!tm) return 'idle';
  if (tm.running) return 'live';
  if (t.status === 'paused') return 'paused';
  if (tm.submittedAt || tm.closedAt) return 'done';
  if (!tm.startedAt) return 'idle';
  return 'idle';
}
