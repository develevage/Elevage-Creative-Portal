import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarRange, X } from 'lucide-react';

/*
 * One date filter, shared by every module.
 *
 * The range lives in the URL (?preset=30d, or ?from=&to=) so a filtered view
 * can be bookmarked, reloaded and shared, and so the back button steps through
 * the ranges you looked at. Everything else on the page just appends
 * `period.qs` to its API call; the server resolves the preset and echoes back
 * the dates it used, which is what the label shows.
 */

export const PRESETS = [
  ['today', 'Today'],
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['90d', '90 days'],
  ['mtd', 'This month'],
  ['last_month', 'Last month'],
  ['qtd', 'This quarter'],
  ['ytd', 'This year'],
  ['all', 'All time'],
];

export function usePeriod(fallback = '30d') {
  const [sp, setSp] = useSearchParams();
  const from = sp.get('from') || '';
  const to = sp.get('to') || '';
  const custom = Boolean(from || to);
  const preset = custom ? 'custom' : (sp.get('preset') || fallback);

  // what every API call appends
  const qs = custom ? `from=${from}&to=${to}` : `preset=${preset}`;

  // keep any other filters on the page intact
  const write = (next) => {
    const p = new URLSearchParams(sp);
    ['preset', 'from', 'to'].forEach((k) => p.delete(k));
    Object.entries(next).forEach(([k, v]) => { if (v) p.set(k, v); });
    setSp(p, { replace: false });
  };

  return {
    preset, from, to, custom, qs,
    setPreset: (v) => write({ preset: v === fallback ? '' : v }),
    setCustom: (f, t) => write({ from: f, to: t }),
    clear: () => write({}),
  };
}

export default function DateRange({ period, label, align = 'end' }) {
  const [open, setOpen] = useState(period.custom);
  const [f, setF] = useState(period.from);
  const [t, setT] = useState(period.to);

  useEffect(() => { setF(period.from); setT(period.to); }, [period.from, period.to]);

  const apply = (e) => {
    e.preventDefault();
    if (!f && !t) return;
    period.setCustom(f || t, t || f);
  };

  return (
    <div className={`daterange ${align === 'end' ? 'to-end' : ''}`}>
      <div className="seg dr-seg">
        {PRESETS.map(([k, name]) => (
          <button key={k} type="button" aria-pressed={period.preset === k}
            onClick={() => { setOpen(false); period.setPreset(k); }}>{name}</button>
        ))}
        <button type="button" aria-pressed={period.custom} onClick={() => setOpen((o) => !o)} title="Pick exact dates">
          <CalendarRange size={14} />
        </button>
      </div>

      {open && (
        <form className="dr-pop panel" onSubmit={apply}>
          <div className="form-grid" style={{ gap: 10 }}>
            <label className="field"><span>From</span>
              <input className="input" type="date" value={f} max={t || undefined} onChange={(e) => setF(e.target.value)} />
            </label>
            <label className="field"><span>To</span>
              <input className="input" type="date" value={t} min={f || undefined} onChange={(e) => setT(e.target.value)} />
            </label>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn sm" disabled={!f && !t}>Apply</button>
            {period.custom && (
              <button type="button" className="btn sm ghost" onClick={() => { period.clear(); setOpen(false); }}>
                <X size={14} /> Clear
              </button>
            )}
          </div>
        </form>
      )}

      {label && <span className="tiny muted dr-label">{label}</span>}
    </div>
  );
}