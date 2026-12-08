import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Timer as TimerIcon, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Avatar, DeptTag, Empty, Loader, TaskStatus } from '../components/ui.jsx';
import Timer, { useTick } from '../components/Timer.jsx';
import { downloadCsv, fmtDuration, fmtMoment, fmtMomentShort, isManager, isVendor, liveActive } from '../utils.js';

/*
 * Time Tracking
 *
 * One row per task, answering the same question each time: when did work start
 * on this, and how long has it taken? The bar under each title splits the
 * journey into waiting (before the start), working, and idle (paused) time, so
 * a slow task shows at a glance whether it sat in a queue or took real effort.
 */

const STATES = [
  { key: 'all', label: 'Everything' },
  { key: 'running', label: 'Running now' },
  { key: 'paused', label: 'Paused' },
  { key: 'not_started', label: 'Not started' },
  { key: 'active', label: 'Still open' },
  { key: 'finished', label: 'Delivered' },
];

/** waiting | working | idle, as a proportion of the whole journey. */
function SplitBar({ tm }) {
  const wait = Math.max(0, tm.waitToStartMs || 0);
  const work = Math.max(0, liveActive(tm));
  const idle = Math.max(0, tm.pausedMs || 0);
  const total = wait + work + idle;
  if (!total) return null;
  const pc = (n) => `${((n / total) * 100).toFixed(1)}%`;
  return (
    <span className="tf-bar" title={`Waited ${fmtDuration(wait)} · worked ${fmtDuration(work)} · idle ${fmtDuration(idle)}`}>
      {wait > 0 && <i className="wait" style={{ width: pc(wait) }} />}
      {work > 0 && <i className="work" style={{ width: pc(work) }} />}
      {idle > 0 && <i className="idle" style={{ width: pc(idle) }} />}
    </span>
  );
}

function Summary({ s }) {
  const cells = [
    { n: s.running, l: 'Running now', cls: s.running ? 'accent' : '' },
    { n: s.notStarted, l: 'Not started yet' },
    { n: s.paused, l: 'Paused' },
    { n: fmtDuration(s.avgWaitToStart), l: 'Avg wait before start' },
    { n: fmtDuration(s.avgActive), l: 'Avg hands-on time' },
    { n: fmtDuration(s.avgTurnaround), l: 'Avg raise to delivery' },
  ];
  return (
    <div className="tf-grid" style={{ marginBottom: 18 }}>
      {cells.map((c) => (
        <div key={c.l} className={`tf-cell ${c.cls || ''}`}>
          <span className="n">{c.n ?? 0}</span>
          <span className="l">{c.l}</span>
        </div>
      ))}
    </div>
  );
}

export default function TimeTracking() {
  const { user, meta } = useAuth();
  const manager = isManager(user);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [people, setPeople] = useState([]);
  const [f, setF] = useState({ state: 'all', department: '', staff: '', days: '30' });

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => { if (v) p.set(k, v); });
    return p.toString();
  }, [f]);

  const load = useCallback(() => {
    setData(null);
    api(`/tasks/timeline?${qs}`).then(setData).catch((e) => setErr(e.message));
  }, [qs]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (manager) api('/users?active=true&role=staff').then(setPeople).catch(() => {}); }, [manager]);

  // One interval for the whole table: every running row re-reads Date.now().
  const anyRunning = Boolean(data?.rows?.some((t) => t.timing?.running));
  useTick(anyRunning);

  if (err) return <div className="error-box">{err}</div>;

  const rows = data?.rows || [];
  const exportCsv = () => downloadCsv(`elevage-time-tracking-${new Date().toISOString().slice(0, 10)}.csv`, rows.map((t) => ({
    task: t.code,
    title: t.title,
    requirement: t.requirement?.code || '',
    department: meta.DEPARTMENTS[t.department]?.label || t.department,
    doneBy: t.sourcing === 'outsourced' ? (t.vendor?.name || '') : (t.assignee?.name || ''),
    status: t.status,
    priority: t.priority,
    raised: t.createdAt,
    pickedUp: t.assignedAt || '',
    started: t.timing.startedAt || '',
    waitBeforeStart: fmtDuration(t.timing.waitToStartMs, { empty: '' }),
    handsOnTime: fmtDuration(liveActive(t.timing), { empty: '' }),
    idleTime: fmtDuration(t.timing.pausedMs, { empty: '' }),
    startToDelivery: fmtDuration(t.timing.runMs, { empty: '' }),
    raiseToDelivery: fmtDuration(t.timing.turnaroundMs, { empty: '' }),
    sessions: t.timing.sessionCount,
    running: t.timing.running ? 'yes' : '',
    delivered: t.timing.submittedAt || '',
    deadline: t.deadline || '',
  })));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Time Tracking</h1>
          <p className="muted">When each task started, how long it waited, and how long it has actually been worked on.</p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={load}><RefreshCw size={16} /> Refresh</button>
          <button className="btn" onClick={exportCsv} disabled={!rows.length}><Download size={16} /> Export CSV</button>
        </div>
      </div>

      <section className="panel filters" style={{ marginBottom: 18 }}>
        <div className="filter-grid">
          <label className="field">
            <span>Show</span>
            <select className="select" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
              {STATES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          {manager && (
            <label className="field">
              <span>Department</span>
              <select className="select" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value, staff: '' })}>
                <option value="">All departments</option>
                {meta.WORK_DEPARTMENTS.map((d) => <option key={d} value={d}>{meta.DEPARTMENTS[d].label}</option>)}
              </select>
            </label>
          )}
          {manager && (
            <label className="field">
              <span>Person</span>
              <select className="select" value={f.staff} onChange={(e) => setF({ ...f, staff: e.target.value })}>
                <option value="">Everyone</option>
                {people.filter((p) => !f.department || p.department === f.department).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            <span>Raised within</span>
            <select className="select" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="">All time</option>
            </select>
          </label>
        </div>
      </section>

      {!data ? <Loader /> : (
        <>
          <Summary s={data.summary} />

          <section className="panel">
            <div className="panel-head">
              <h2 className="row" style={{ gap: 8 }}><TimerIcon size={18} /> {rows.length} task{rows.length === 1 ? '' : 's'}</h2>
              <div className="tf-legend">
                <span><i style={{ background: 'var(--line)' }} /> Waiting</span>
                <span><i style={{ background: 'var(--coral)' }} /> Working</span>
                <span><i style={{ background: 'var(--flag-orange-soft)' }} /> Idle</span>
              </div>
            </div>

            {rows.length === 0 ? (
              <Empty title="Nothing to show">No tasks match these filters.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="time-table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>{isVendor(user) ? 'Vendor' : 'Who'}</th>
                      <th>Status</th>
                      <th>Work started</th>
                      <th>Work finished</th>
                      <th className="num" title="Picked up → started: how long the task sat before anyone began">Waited</th>
                      <th className="num" title="Time actually worked, with pauses taken out">Hands-on</th>
                      <th className="num" title="From the moment the requirement was raised to the moment it was delivered">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((t) => {
                      const tm = t.timing;
                      return (
                        <tr key={t._id} className={tm.running ? 'running' : ''}>
                          <td>
                            <Link to={`/tasks/${t._id}`} className="ttl">{t.title}</Link>
                            <span className="code">{t.code}{t.requirement ? ` · ${t.requirement.code}` : ''}</span>
                            <SplitBar tm={tm} />
                          </td>
                          <td>
                            {t.sourcing === 'outsourced'
                              ? <span className="small">{t.vendor?.name || 'Vendor'}</span>
                              : t.assignee
                                ? <span className="row small" style={{ gap: 6, flexWrap: 'nowrap' }}><Avatar name={t.assignee.name} department={t.assignee.department} size="sm" />{t.assignee.name}</span>
                                : <span className="small dim">Unassigned</span>}
                            <div style={{ marginTop: 4 }}><DeptTag dept={t.department} meta={meta} /></div>
                          </td>
                          <td>
                            <TaskStatus status={t.status} sourcing={t.sourcing} meta={meta} />
                            {tm.running && <div style={{ marginTop: 4 }}><Timer task={t} /></div>}
                          </td>
                          <td className="num small">
                            {tm.startedAt ? <b title={fmtMoment(tm.startedAt)}>{fmtMomentShort(tm.startedAt)}</b> : <span className="dim">Not started</span>}
                            {tm.sessionCount > 1 && <div className="tiny dim">{tm.sessionCount} sessions</div>}
                          </td>
                          <td className="num small">
                            {tm.submittedAt
                              ? <b title={fmtMoment(tm.submittedAt)}>{fmtMomentShort(tm.submittedAt)}</b>
                              : <span className="dim">{tm.running ? 'Running' : t.status === 'paused' ? 'Paused' : '—'}</span>}
                            {tm.closedAt && <div className="tiny dim" title={`Closed by review ${fmtMoment(tm.closedAt)}`}>closed {fmtMomentShort(tm.closedAt)}</div>}
                          </td>
                          <td className="num" title={t.assignedAt ? `Picked up ${fmtMoment(t.assignedAt)}` : ''}>{fmtDuration(tm.waitToStartMs)}</td>
                          <td className="num"><b>{fmtDuration(liveActive(tm))}</b></td>
                          <td className="num">
                            {fmtDuration(tm.turnaroundMs)}
                            {tm.overBy !== null && (
                              <div className={`tiny ${tm.overBy > 0 ? 'late-text' : 'ok-text'}`}>
                                {tm.overBy > 0 ? `${fmtDuration(tm.overBy)} late` : `${fmtDuration(-tm.overBy)} early`}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}