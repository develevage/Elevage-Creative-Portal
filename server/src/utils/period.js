import { DAY } from './dates.js';

/*
 * One date range, resolved the same way for every module.
 *
 * Every list and analytics endpoint takes ?preset=30d, or an explicit
 * ?from=YYYY-MM-DD&to=YYYY-MM-DD. Explicit dates win. The resolved range is
 * echoed back in the response so the UI can label what it is showing without
 * re-deriving it and drifting out of step with the server.
 *
 * `prev` is the window of equal length immediately before this one, which is
 * what makes "up 12% on the previous 30 days" possible.
 */

export const PRESETS = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  mtd: 'This month',
  last_month: 'Last month',
  qtd: 'This quarter',
  ytd: 'This year',
  all: 'All time',
};

const startOf = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOf = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function resolvePeriod(q = {}, fallback = '30d') {
  const now = new Date();
  const today = startOf(now);

  // explicit dates beat any preset
  if (isDate(q.from) || isDate(q.to)) {
    const to = isDate(q.to) ? endOf(new Date(`${q.to}T12:00:00`)) : endOf(now);
    const from = isDate(q.from) ? startOf(new Date(`${q.from}T12:00:00`)) : startOf(new Date(+to - 29 * DAY));
    return withPrev({ from, to, preset: 'custom', label: 'Custom range' });
  }

  const preset = PRESETS[q.preset] ? q.preset : fallback;
  const y = now.getFullYear();
  const m = now.getMonth();
  let from;
  let to = endOf(now);

  switch (preset) {
    case 'today': from = today; break;
    case '7d': from = startOf(new Date(+today - 6 * DAY)); break;
    case '90d': from = startOf(new Date(+today - 89 * DAY)); break;
    case 'mtd': from = new Date(y, m, 1); break;
    case 'last_month': from = new Date(y, m - 1, 1); to = endOf(new Date(y, m, 0)); break;
    case 'qtd': from = new Date(y, Math.floor(m / 3) * 3, 1); break;
    case 'ytd': from = new Date(y, 0, 1); break;
    case 'all': return { from: null, to: null, preset: 'all', label: PRESETS.all, days: null, prev: null };
    default: from = startOf(new Date(+today - 29 * DAY));
  }
  return withPrev({ from, to, preset, label: PRESETS[preset] });
}

function withPrev(p) {
  const span = p.to - p.from;
  return {
    ...p,
    days: Math.max(1, Math.round(span / DAY)),
    prev: { from: new Date(+p.from - span - 1), to: new Date(+p.from - 1) },
  };
}

/** Mongo match fragment for one date field, or {} when the period is "all time". */
export const inPeriod = (p, field = 'createdAt') =>
  (p?.from ? { [field]: { $gte: p.from, $lte: p.to } } : {});

export const inPrev = (p, field = 'createdAt') =>
  (p?.prev ? { [field]: { $gte: p.prev.from, $lte: p.prev.to } } : {});

/**
 * Even buckets across the period for a trend line: days for a short window,
 * weeks for a long one, so the chart never ends up with 365 points.
 */
export function buckets(p) {
  const from = p.from || new Date(Date.now() - 29 * DAY);
  const to = p.to || new Date();
  const days = Math.max(1, Math.round((to - from) / DAY) + 1);
  const step = days <= 45 ? 1 : days <= 190 ? 7 : 30;
  const out = [];
  for (let s = startOf(from); s <= to; s = new Date(+s + step * DAY)) {
    const end = new Date(Math.min(+to, +s + step * DAY - 1));
    out.push({
      day: s.toISOString().slice(0, 10),
      label: s.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      start: s, end,
      raised: 0, delivered: 0, closed: 0, leads: 0, converted: 0,
    });
  }
  const index = (date) => {
    if (!date) return -1;
    const t = new Date(date);
    if (t < from || t > to) return -1;
    return Math.min(out.length - 1, Math.floor((startOf(t) - startOf(from)) / (step * DAY)));
  };
  return { rows: out, index, step };
}