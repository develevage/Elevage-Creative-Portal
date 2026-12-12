import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Hand, Users, BarChart3, History, Flag, RefreshCw, Megaphone, BellRing } from 'lucide-react';
import { api, post } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import TaskRow from '../components/TaskRow.jsx';
import Analytics from '../components/Analytics.jsx';
import DateRange, { usePeriod } from '../components/DateRange.jsx';
import { LineChart, HBars, COLORS } from '../components/Charts.jsx';
import StatusFlow from '../components/StatusFlow.jsx';
import { StreakBanner } from '../components/Celebration.jsx';
import { useTick } from '../components/Timer.jsx';
import { Loader, Empty, DeptTag, Due, PriorityPill, ReqStatus, UsageTag, Stat, PerformancePill, Modal, Avatar, DirectorTag } from '../components/ui.jsx';
import { canRaise, isManager, isAdmin, isVendor, ago, fmtDate, fmtDuration, OPEN_REQUIREMENT, ACTIVE_TASKS } from '../utils.js';

function Panel({ title, note, children, link, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head"><h2>{title}</h2>{link || (note && <span className="small muted">{note}</span>)}</div>
      {children}
    </section>
  );
}

const openUpdate = (r) => (r.updateRequests || []).find((u) => u.status === 'open');

function RequirementList({ list, meta, showTasks, action, empty = 'Nothing here' }) {
  if (!list.length) return <Empty title={empty} />;
  return (
    <div className="list">
      {list.map((r) => {
        const upd = r.status === 'update_needed' ? openUpdate(r) : null;
        return (
          <div key={r._id} className="list-row">
            <Link to={`/requirements/${r._id}`} style={{ minWidth: 0, textDecoration: 'none' }}>
              <div className="t">{r.title}</div>
              <div className="row small" style={{ gap: 6, marginTop: 4 }}>
                <span className="code">{r.code} · {meta.REQUIREMENT_TYPES[r.type]}</span>
                <UsageTag value={r.usageType} meta={meta} />
                {r.campaign?.name && <span className="pill">{r.campaign.name}</span>}
                <DeptTag dept={r.department} meta={meta} />
                {r.sourcing === 'outsourced' && <span className="pill out-tag">Outsourced</span>}
                <DirectorTag show={r.fromDirector} />
                <span className="muted">{r.raisedBy?.name} · {ago(r.createdAt)}</span>
              </div>
              {upd && <div className="small update-reason">Update: {upd.reason}</div>}
              {showTasks && r.tasks?.length > 0 && (
                <div className="row tiny muted" style={{ gap: 8, marginTop: 6 }}>
                  {r.tasks.filter((t) => t.status !== 'cancelled').map((t) => (
                    <span key={t._id}>{t.sourcing === 'outsourced' ? (t.vendor?.name || 'Vendor') : meta.DEPARTMENTS[t.department].label.split(' ')[0]}: {(t.sourcing === 'outsourced' ? meta.OUTSOURCE_STATUS : meta.TASK_STATUS)[t.status].toLowerCase()}{t.assignee ? ` (${t.assignee.name})` : ''}</span>
                  ))}
                </div>
              )}
            </Link>
            <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
              <PriorityPill value={r.priority} />
              <Due date={r.deadline} closed={!OPEN_REQUIREMENT.includes(r.status)} />
              <PerformancePill rating={r.performance?.rating} meta={meta} />
              <ReqStatus status={r.status} meta={meta} />
              {action?.(r)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Alert popup (custom alerts from director / admin / coordinator) ---------------- */
function AlertPopup() {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => { api('/notifications?unread=true&type=alert&limit=10').then((r) => setAlerts(r.items)).catch(() => {}); }, []);
  if (!alerts.length) return null;
  const dismiss = async () => {
    await post('/notifications/read-all', { type: 'alert' }).catch(() => {});
    window.dispatchEvent(new Event('cd:notifications'));
    setAlerts([]);
  };
  return (
    <Modal title={alerts.length > 1 ? `${alerts.length} alerts` : 'Alert'} onClose={dismiss}>
      <div className="stack">
        {alerts.map((a) => (
          <div key={a._id} className="alert-item">
            <BellRing size={18} />
            <div><b>{a.title}</b><p className="small" style={{ marginTop: 2 }}>{a.message}</p><span className="tiny muted">{ago(a.createdAt)}</span></div>
          </div>
        ))}
        <button className="btn" onClick={dismiss}>Got it</button>
      </div>
    </Modal>
  );
}

/* ---------------- Director / Admin / Coordinator ---------------- */
/*
 * 📅 What is coming up — my meetings first, then the rest of the team's for
 * a coordinator. Anything already past without minutes is flagged.
 */
function UpcomingMeetings({ m, meta }) {
  if (!m || (!m.mine?.length && !m.team?.length && !m.counts?.needMinutes)) return null;
  const row = (x, mine) => {
    const past = new Date(x.scheduledAt) < new Date();
    return (
      <Link key={x._id} to={`/meetings?client=${x.client?._id || ''}`} className="free-row">
        <span className={`meet-dot ${past ? 'overdue' : ''}`} />
        <span className="who">
          <b>{x.title}</b>
          <span className="tiny muted">
            {x.client?.name} · {new Date(x.scheduledAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
            {!mine && x.organizer?.name ? ` · ${x.organizer.name}` : ''}
          </span>
        </span>
        <span className="pill">{meta.MEETING_MODES?.[x.mode]?.label || x.mode}</span>
      </Link>
    );
  };
  return (
    <Panel title="Meetings" link={<Link to="/meetings" className="small">Open meetings</Link>}>
      {m.counts?.needMinutes > 0 && (
        <p className="tiny orange-text" style={{ marginBottom: 8 }}>
          {m.counts.needMinutes} past meeting{m.counts.needMinutes === 1 ? '' : 's'} with no minutes yet
        </p>
      )}
      {m.mine?.length > 0 ? <div className="free-list">{m.mine.map((x) => row(x, true))}</div>
        : <Empty title="Nothing in your diary">No meetings scheduled for you.</Empty>}
      {m.team?.length > 0 && (
        <>
          <hr className="sep" />
          <p className="tiny muted" style={{ marginBottom: 8 }}>Elsewhere in the team</p>
          <div className="free-list">{m.team.map((x) => row(x, false))}</div>
        </>
      )}
    </Panel>
  );
}

/*
 * 🌡️ The BD pipeline — leads only. Hot/warm/cold is the headline, but a lead
 * with nothing in the diary is the one that actually goes cold, so that list
 * is the half worth acting on.
 */
function LeadPipeline({ l, meta }) {
  if (!l || (!l.counts.total && !l.period?.converted)) return null;
  return (
    <Panel title="Lead pipeline" link={<Link to="/leads" className="small">Open leads</Link>}>
      <div className="mini-stats">
        <span className="ms lead-hot">Hot <b>{l.counts.hot}</b></span>
        <span className="ms lead-warm">Warm <b>{l.counts.warm}</b></span>
        <span className="ms lead-cold">Cold <b>{l.counts.cold}</b></span>
        <span className="ms f-grey">No meeting booked <b>{l.counts.noMeeting}</b></span>
      </div>

      {l.needsContact.length === 0 ? (
        <Empty title="Every live lead has a meeting booked">
          {l.counts.total ? 'Nothing is going quiet.' : 'Add a lead to start the pipeline.'}
        </Empty>
      ) : (
        <>
          <p className="tiny muted" style={{ marginBottom: 8 }}>
            Nothing booked with these — oldest first
          </p>
          <div className="free-list">
            {l.needsContact.map((x) => (
              <Link key={x._id} to={`/meetings?client=${x._id}`} className="free-row">
                <span className={`meet-dot overdue`} />
                <span className="who">
                  <b>{x.name}</b>
                  <span className="tiny muted">{x.code}{x.owner?.name ? ` · ${x.owner.name}` : ''}{x.meetings.total ? ` · last met ${fmtDate(x.meetings.lastAt)}` : ' · never met'}</span>
                </span>
                <span className={`pill lead-${x.tag}`}>{meta.CLIENT_TAGS?.[x.tag]?.label || x.tag}</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}

/*
 * 🏢 Client analytics — which converted clients bring the most work.
 */
function ClientStats({ c, meta }) {
  if (!c || !c.counts.total) return null;
  return (
    <Panel title="Clients" link={<Link to="/clients" className="small">Open clients</Link>}>
           <div className="mini-stats">
        <span className="ms f-blue">Clients <b>{c.counts.total}</b></span>
        <span className="ms f-grey">Requirements <b>{c.totals.requirements}</b></span>
        <span className="ms f-green">Delivered <b>{c.totals.completed}</b></span>
        <span className="ms f-grey">Tasks done <b>{c.totals.tasksCompleted}</b></span>
      </div>

      {c.top.length === 0 ? (
        <Empty title="No work linked to a client yet">
          Pick a client when raising a requirement and it will show up here.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="people">
                       <thead><tr><th>Client</th><th>Requirements</th><th>Open</th><th>Done</th><th>Tasks done</th></tr></thead>
            <tbody>
              {c.top.map((x) => (
                <tr key={x._id}>
                  <td>
                    <Link to={`/requirements?client=${x._id}`} style={{ fontWeight: 600, textDecoration: 'none' }}>{x.name}</Link>
                    <span className="code" style={{ display: 'block' }}>{x.code}</span>
                  </td>
                  <td className="mono"><b>{x.stats.requirements.total}</b></td>
                  <td className="mono">{x.stats.requirements.open || '–'}</td>
                  <td className="mono">{(x.stats.requirements.completed + x.stats.requirements.fulfilled) || '–'}</td>
                  <td className="mono">{x.stats.tasks.completed || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/*
 * 👤 Who's free— staff with no active task, longest idle first, so a
 * coordinator can see at a glance who to hand the next requirement to.
 */
function Availability({ a, meta }) {
  if (!a) return null;
  const { free, busy, counts } = a;
  return (
    <Panel
      title={`Who's free · ${counts.free} of ${counts.total}`}
      link={<Link to="/funnel" className="small">Open Priority Funnel</Link>}
    >
      {free.length === 0 ? (
        <Empty title="Everyone has work">No one is sitting idle right now.</Empty>
      ) : (
        <div className="free-list">
          {free.map((r) => (
            <Link key={r.user._id} to={`/funnel?staff=${r.user._id}`} className="free-row">
              <Avatar name={r.user.name} department={r.user.department} size="sm" />
              <span className="who">
                <b>{r.user.name}</b>
                <span className="tiny muted">{meta.DEPARTMENTS[r.user.department]?.label || r.user.department}</span>
              </span>
              <span className="pill ready">
                {r.freeSince ? `Free · ${ago(r.freeSince)}` : 'Free · no tasks yet'}
              </span>
            </Link>
          ))}
        </div>
      )}

      {busy.length > 0 && (
        <>
          <hr className="sep" />
          <p className="tiny muted" style={{ marginBottom: 8 }}>Currently loaded</p>
          <div className="free-list">
            {busy.slice(0, 6).map((r) => (
              <Link key={r.user._id} to={`/funnel?staff=${r.user._id}`} className="free-row">
                <Avatar name={r.user.name} department={r.user.department} size="sm" />
                <span className="who">
                  <b>{r.user.name}</b>
                  <span className="tiny muted">
                    {r.running ? `${r.running} in progress` : `${r.notStarted} not started`}
                    {r.paused ? ` · ${r.paused} paused` : ''}
                  </span>
                </span>
                <span className={`pill ${r.overdue ? 'late' : ''}`}>
                  {r.active} task{r.active === 1 ? '' : 's'}{r.overdue ? ` · ${r.overdue} late` : ''}
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}

/*
 * ⏱ Timeframe strip — what is on the clock right now, and how long work has
 * been taking. Clicking through goes to the Time Tracking page, filtered.
 */
function TimeStrip({ t, mine }) {
  useTick(Boolean(t?.runningNow || t?.running));
  if (!t) return null;
  const running = t.runningNow ?? t.running ?? 0;
  return (
    <div className="tf-grid" style={{ marginBottom: 18 }}>
      <Link to="/time?state=running" className={`tf-cell ${running ? 'accent' : ''}`} style={{ textDecoration: 'none' }}>
        <span className="n">{running}</span>
        <span className="l">{mine ? 'My tasks running now' : 'Tasks running now'}</span>
      </Link>
      <Link to="/time?state=not_started" className="tf-cell" style={{ textDecoration: 'none' }}>
        <span className="n">{t.notStarted ?? 0}</span>
        <span className="l">Assigned, not started</span>
      </Link>
      {!mine && (
        <Link to="/time?state=paused" className="tf-cell" style={{ textDecoration: 'none' }}>
          <span className="n">{t.pausedNow ?? 0}</span>
          <span className="l">Paused</span>
        </Link>
      )}
      <div className="tf-cell">
        <span className="n">{fmtDuration(t.avgWaitToStart)}</span>
        <span className="l">Avg wait before starting</span>
      </div>
      <div className="tf-cell">
        <span className="n">{fmtDuration(t.avgActive)}</span>
        <span className="l">Avg hands-on time</span>
      </div>
      <div className="tf-cell">
        <span className="n">{fmtDuration(mine ? t.avgActive : t.avgTurnaround)}</span>
        <span className="l">{mine ? 'Avg per finished task' : 'Avg raise to delivery'}</span>
      </div>
    </div>
  );
}

/*
 * 📊 The funnel, in one strip: what came in over the period, what is still
 * moving, and what went out — with the change on the previous window of the
 * same length so a number has something to be measured against.
 */
function Pipeline({ p, label }) {
  if (!p) return null;
  const Arrow = ({ n }) => <span className={`pl-delta ${n > 0 ? 'up' : n < 0 ? 'down' : ''}`}>{n > 0 ? '▲' : n < 0 ? '▼' : '–'} {Math.abs(n)}%</span>;
  return (
    <section className="panel pipeline">
      <div className="panel-head">
        <h2>Requirement pipeline</h2>
        <span className="small muted">{label}</span>
      </div>
      <div className="pl-top">
        <Link to="/requirements?status=all" className="pl-big">
          <span className="pl-n">{p.raised}</span>
          <span className="pl-l">Raised <Arrow n={p.change.raised} /></span>
        </Link>
        <span className="pl-arrow" aria-hidden="true" />
        <Link to="/requirements?status=ongoing" className="pl-big">
          <span className="pl-n">{p.openNow}</span>
          <span className="pl-l">Open right now</span>
        </Link>
        <span className="pl-arrow" aria-hidden="true" />
        <Link to="/requirements?status=fulfilled" className="pl-big good">
          <span className="pl-n">{p.delivered}</span>
          <span className="pl-l">Delivered <Arrow n={p.change.delivered} /></span>
        </Link>
        <div className="pl-rate">
          <span className="pl-ring" style={{ '--v': `${p.completionRate}%` }}><b>{p.completionRate}%</b></span>
          <span className="tiny muted">of what was raised<br />this period is done</span>
        </div>
      </div>
      <div className="pl-stages">
        {p.stages.map((st) => (
          <span key={st.key} className={`pl-stage ${st.n ? '' : 'zero'}`}>
            <b>{st.n}</b> {st.label}
          </span>
        ))}
      </div>
    </section>
  );
}

/*
 * 🔔 Only what actually needs a person. A dashboard full of zeros teaches you
 * to stop reading it, so anything at zero is left out entirely and the panel
 * says so plainly when there is nothing waiting.
 */
function Attention({ c, directorWaiting }) {
  const items = [
    { k: 'new', n: c.pendingReview, label: 'to review', to: '/requirements?status=new', tone: 'warn' },
    { k: 'assign', n: c.toAssign, label: 'to assign', to: '/requirements?status=approved', tone: 'warn' },
    { k: 'director', n: c.directorWaiting ?? directorWaiting.length, label: '⭐ director requests open', to: '/requirements?fromDirector=true', tone: 'warn' },
    { k: 'ready', n: c.readyToFulfill, label: 'ready to fulfill', to: '/requirements?status=ready', tone: 'good' },
    { k: 'update', n: c.updateRequests, label: 'update requests', to: '/requirements?status=update_needed', tone: 'orange' },
    { k: 'review', n: c.awaitingReview, label: 'tasks to review', to: '/tasks?view=review', tone: '' },
    { k: 'unassigned', n: c.unassigned, label: 'tasks unassigned', to: '/tasks?view=active', tone: '' },
    { k: 'conflict', n: c.conflicts, label: 'conflict requests', to: '/tasks?view=conflicts', tone: 'late' },
    { k: 'overdue', n: c.overdue, label: 'overdue tasks', to: '/tasks?view=today', tone: 'late' },
  ].filter((x) => x.n > 0);

  return (
    <section className="panel attention">
      <div className="panel-head"><h2>Needs attention</h2>{items.length > 0 && <span className="small muted">{items.length} thing{items.length === 1 ? '' : 's'} waiting</span>}</div>
      {items.length === 0 ? (
        <p className="small ok-text" style={{ fontWeight: 600 }}>Nothing is waiting on you. Everything raised has been reviewed, assigned and is on track.</p>
      ) : (
        <div className="att-grid">
          {items.map((x) => (
            <Link key={x.k} to={x.to} className={`att ${x.tone}`}>
              <b>{x.n}</b><span>{x.label}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/* 🏭 Which department is carrying what, over the period. */
function DeptLoad({ rows, label }) {
  if (!rows?.length) return null;
  const bars = rows.map((r) => ({
    key: r.key, label: r.label,
    values: [
      { key: 'closed', label: 'Delivered', n: r.closed, color: COLORS.green },
      { key: 'active', label: 'In hand', n: r.active, color: COLORS.blue },
      { key: 'overdue', label: 'Overdue', n: r.overdue, color: COLORS.red },
    ],
  }));
  return (
    <Panel title="Department workload" link={<span className="small muted">{label}</span>}>
      <HBars rows={bars} />
      <div className="dept-foot">
        {rows.map((r) => (
          <span key={r.key} className="tiny muted">
            <b>{r.label}:</b> {r.avgActiveMs ? `${fmtDuration(r.avgActiveMs)} avg hands-on` : 'no finished work yet'}
            {r.unassigned ? ` · ${r.unassigned} unassigned` : ''}
          </span>
        ))}
      </div>
    </Panel>
  );
}

/* 📈 Raised vs delivered vs tasks closed, bucketed to suit the range. */
function TrendPanel({ rows, label }) {
  if (!rows?.length) return null;
  return (
    <Panel title="Delivery trend" link={<span className="small muted">{label}</span>}>
      <LineChart points={rows} series={[
        { key: 'raised', label: 'Raised', color: COLORS.tech },
        { key: 'delivered', label: 'Delivered', color: COLORS.green },
        { key: 'closed', label: 'Tasks closed', color: COLORS.blue },
      ]} />
    </Panel>
  );
}

/* 🔁 How the lead book turned into clients over the period. */
function Conversion({ l, meta }) {
  if (!l?.period) return null;
  const p = l.period;
  const tags = [
    ['hot', COLORS.hot], ['warm', COLORS.warm], ['cold', COLORS.cold],
  ].map(([k, color]) => ({ k, color, n: p.convertedByTag[k] || 0, label: meta.CLIENT_TAGS?.[k]?.label || k }));
  const max = Math.max(1, ...tags.map((t) => t.n));

  return (
    <Panel title="Lead conversion" link={<Link to="/leads" className="small">Open leads</Link>}>
      <div className="conv-top">
        <div className="conv-fig"><b>{p.added}</b><span>leads added</span></div>
        <div className="conv-fig good"><b>{p.converted}</b><span>became clients</span></div>
        <div className="conv-fig quiet"><b>{p.lost}</b><span>written off</span></div>
      </div>

      <div className="conv-bars">
        {tags.map((t) => (
          <div key={t.k} className="conv-bar">
            <span className="tiny">{t.label}</span>
            <span className="conv-track"><i style={{ width: `${(t.n / max) * 100}%`, background: t.color }} /></span>
            <b className="mono">{t.n}</b>
          </div>
        ))}
      </div>
      <p className="tiny muted" style={{ marginTop: 6 }}>How warm they were when they converted</p>

      <div className="mini-stats" style={{ marginTop: 12, marginBottom: 0 }}>
        <span className="ms f-green">Conversion rate <b>{p.conversionRate}%</b></span>
        <span className="ms f-grey">Avg lead → client <b>{p.avgDaysToConvert != null ? `${p.avgDaysToConvert}d` : '–'}</b></span>
        <span className="ms f-blue">Live leads <b>{l.counts.total}</b></span>
      </div>

      {p.sources.length > 0 && (
        <>
          <hr className="sep" />
          <p className="tiny muted" style={{ marginBottom: 6 }}>Where this period's leads came from</p>
          <div className="row" style={{ gap: 6 }}>
            {p.sources.map((s) => <span key={s.source} className="pill">{s.source} <b>{s.n}</b></span>)}
          </div>
        </>
      )}
    </Panel>
  );
}

function ManagerView({ d, meta, user, label }) {
  const c = d.counts;
  const o = d.outsourced;
  const directorWaiting = d.directorWaiting || [];
  return (
    <>
      <Pipeline p={d.pipeline} label={label} />

      <div className="dash-grid mt">
        <Attention c={c} directorWaiting={directorWaiting} />
        <DeptLoad rows={d.departments} label={label} />
      </div>

      <div className="dash-grid mt">
        <TrendPanel rows={d.trend} label={label} />
        <Conversion l={d.leads} meta={meta} />
      </div>

      <h2 className="section-title">On the clock <Link to="/time" className="small">Time Tracking</Link></h2>
      <TimeStrip t={d.timing} />

      {/* ⭐ Director requests nobody has taken yet – coordinators can assign them */}
      {directorWaiting.length > 0 && (
        <Panel
          title="⭐ Director requests – not taken yet"
          note="Open for self-assign · assign if nobody takes it"
          className="director-panel"
          link={<Link to="/requirements?fromDirector=true" className="small">See all</Link>}
        >
          <div className="list">{directorWaiting.map((t) => (
            <TaskRow key={t._id} t={t} meta={meta} action={<Link to={`/tasks/${t._id}`} className="btn sm ghost">Assign</Link>} />
          ))}</div>
        </Panel>
      )}

      <div className={`dash-grid ${directorWaiting.length ? 'mt' : ''}`}>
        <div className="stack" style={{ gap: 18 }}>
          <Panel title="New – review & categorise" note="Approve as internal or outsourced" link={<Link to="/requirements?status=new" className="small">Open zone</Link>}>
            <RequirementList list={d.pendingReview} meta={meta} empty="Nothing waiting for review"
              action={(r) => <Link to={`/requirements/${r._id}`} className="btn sm">Review</Link>} />
          </Panel>
          <Panel title="Approved – assign tasks" note="Create tasks for staff or a vendor">
            <RequirementList list={d.toAssign} meta={meta} empty="Nothing waiting for assignment"
              action={(r) => <Link to={`/requirements/${r._id}`} className="btn sm ghost">Assign</Link>} />
          </Panel>
        </div>
        <div className="stack" style={{ gap: 18 }}>
          <Panel title="Track requirement fulfillment" note="All tasks closed">
            <RequirementList list={d.readyToFulfill} meta={meta} empty="Nothing ready to fulfill"
              action={(r) => <Link to={`/requirements/${r._id}`} className="btn sm go">{r.status === 'update_needed' ? 'Fulfill update' : 'Fulfill'}</Link>} />
          </Panel>
          {d.updateRequests.length > 0 && (
            <Panel title="Update requests" note="Back with the same staff / vendor" className="flag-panel orange">
              <RequirementList list={d.updateRequests} meta={meta} />
            </Panel>
          )}
          {d.conflicts.length > 0 && (
            <Panel title="Conflict requests" note="Staff asked for re-ordering">
              <div className="list">{d.conflicts.map((t) => (
                <Link key={t._id} to={`/tasks/${t._id}`} className="list-row">
                  <div style={{ minWidth: 0 }}><div className="t">{t.title}</div><div className="small muted clamp2">{t.conflict.reason}</div></div>
                  <PriorityPill value={t.priority} />
                </Link>
              ))}</div>
            </Panel>
          )}
        </div>
      </div>

           <div className="dash-grid mt">
                <Availability a={d.availability} meta={meta} />
                        <LeadPipeline l={d.leads} meta={meta} />
        <ClientStats c={d.clients} meta={meta} />
        <UpcomingMeetings m={d.meetings} meta={meta} />
        <Panel title="Priority queues"link={<Link to="/funnel" className="small">Open Priority Funnel</Link>}>
          <div className="table-wrap">
            <table className="people">
              <thead><tr><th>Staff</th><th>High</th><th>Medium</th><th>Low</th><th>Total</th><th>Overdue</th></tr></thead>
              <tbody>
                {d.queues.map((q) => (
                  <tr key={q.user._id}>
                    <td><Link to={`/funnel?staff=${q.user._id}`} className="row" style={{ gap: 8, textDecoration: 'none' }}><Avatar name={q.user.name} department={q.user.department} size="sm" />{q.user.name}</Link></td>
                    <td className="mono">{q.high || '–'}</td><td className="mono">{q.medium || '–'}</td><td className="mono">{q.low || '–'}</td>
                    <td className="mono"><b>{q.total}</b></td><td className={`mono ${q.overdue ? 'late-text' : ''}`}>{q.overdue || '–'}</td>
                  </tr>
                ))}
                {Object.entries(d.unassignedCounts).map(([dept, n]) => (
                  <tr key={dept}><td className="muted">Unassigned · {meta.DEPARTMENTS[dept].label}</td><td colSpan={3} /><td className="mono">{n}</td><td /></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Outsourced projects" link={<Link to="/outsourced" className="small">Open zone</Link>}>
          <div className="mini-stats">
            <span className="ms f-grey">Pending <b>{o.counts.pending}</b></span>
            <span className="ms f-yellow">Ongoing <b>{o.counts.ongoing}</b></span>
            <span className="ms f-orange">Paused <b>{o.counts.paused}</b></span>
            <span className="ms f-green">Fulfilled <b>{o.counts.fulfilled}</b></span>
          </div>
          {o.tasks.length ? <div className="list">{o.tasks.map((t) => <TaskRow key={t._id} t={t} meta={meta} />)}</div> : <Empty title="No outsourced work in progress" />}
        </Panel>
      </div>

      <div className="dash-grid mt">
        <Panel title="Reminders & overdue" note="Due today or overdue">
          {d.today.length ? <div className="list">{d.today.map((t) => <TaskRow key={t._id} t={t} meta={meta} />)}</div> : <Empty title="Nothing due today" />}
        </Panel>
        <Panel title="Tasks to review" note="Submitted, waiting for you">
          {d.pendingTaskReview.length ? <div className="list">{d.pendingTaskReview.map((t) => <TaskRow key={t._id} t={t} meta={meta} />)}</div> : <Empty title="Nothing to review" />}
        </Panel>
      </div>

      <Panel title="Usage & performance updates" note="Marked by marketing / raisers" className="mt">
        {d.usageUpdates.length === 0 ? <Empty title="No usage updates yet" /> : (
          <div className="list">{d.usageUpdates.map((r) => (
            <Link key={r._id} to={`/requirements/${r._id}`} className="list-row">
              <div style={{ minWidth: 0 }}>
                <div className="t">{r.title}</div>
                <div className="small muted clamp2">{r.usage?.note}</div>
                <div className="tiny muted">{r.usage?.by?.name} · used {fmtDate(r.usage?.date || r.usage?.at)}{r.campaign?.name ? ` · ${r.campaign.name}` : ''}</div>
              </div>
              <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><PerformancePill rating={r.performance?.rating} meta={meta} /><ReqStatus status={r.status} meta={meta} /></div>
            </Link>
          ))}</div>
        )}
      </Panel>

      <Panel title="Progress by department" className="mt">
        <div className="table-wrap">
          <table className="people">
            <thead><tr><th>Department</th><th>Open requirements</th><th>Not assigned</th><th>Assigned</th><th>In progress</th><th>Awaiting review</th><th>Overdue</th></tr></thead>
            <tbody>{d.byDepartment.map((r) => (
              <tr key={r.key}>
                <td><DeptTag dept={r.key} meta={meta} /></td>
                <td className="mono">{r.raises ? r.requirementsOpen : '—'}</td>
                {r.tasks ? (<>
                  <td className="mono">{r.tasks.open}</td><td className="mono">{r.tasks.assigned}</td><td className="mono">{r.tasks.in_progress}</td>
                  <td className="mono">{r.tasks.review}</td><td className={`mono ${r.tasks.overdue ? 'late-text' : ''}`}>{r.tasks.overdue}</td>
                </>) : <td colSpan={5} className="muted small">Raises requirements only</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Panel>

      <div className="dash-grid mt">
        <Link to="/reports" className="panel link-panel"><BarChart3 size={20} /><div><h3>Reports & analytics</h3><p className="small muted">Filters, staff, outsourcing, campaigns, performance</p></div></Link>
        {isAdmin(user) && d.users
          ? <Link to="/users" className="panel link-panel"><Users size={20} /><div><h3>User & role management</h3><p className="small muted">{d.users.director || 0} directors, {d.users.admin || 0} admins, {d.users.coordinator || 0} coordinators, {d.users.staff || 0} staff, {d.users.vendor || 0} vendors</p></div></Link>
          : <Link to="/audit" className="panel link-panel"><History size={20} /><div><h3>Audit log</h3><p className="small muted">Every status change and action</p></div></Link>}
      </div>
    </>
  );
}

/* ---------------- Staff (Creative / Production) ---------------- */
// Tabs: Assigned · In Progress · Fulfilled · Update Needed · Completed
function staffTab(t) {
  if (t.update?.active && ACTIVE_TASKS.includes(t.status)) return 'update';
  if (['open', 'assigned'].includes(t.status)) return 'assigned';
  if (['in_progress', 'paused'].includes(t.status)) return 'progress';
  if (t.status === 'completed') return 'fulfilled';
  if (t.status === 'closed') return t.requirement?.status === 'task_completed' ? 'completed' : 'fulfilled';
  return null;
}
const STAFF_TABS = [['assigned', 'Assigned', ''], ['progress', 'In Progress', 'tile-yellow'], ['fulfilled', 'Fulfilled', 'tile-green'], ['update', 'Update Needed', 'tile-orange'], ['completed', 'Completed', 'tile-blue']];

function StaffView({ s, meta, onTake, taking }) {
  const [tab, setTab] = useState('assigned');
  const counts = Object.fromEntries(STAFF_TABS.map(([k]) => [k, s.tasks.filter((t) => staffTab(t) === k).length]));
  const list = s.tasks.filter((t) => staffTab(t) === tab);
  const directorRequests = s.directorRequests || [];
  // Director requests are shown in their own panel, so leave them out of "Available"
  const otherAvailable = s.available.filter((t) => !t.requirement?.fromDirector);
  const takeBtn = (t) => (
    <button className="btn sm" disabled={Boolean(taking)} onClick={() => onTake(t)}><Hand size={15} /> {taking === t._id ? 'Taking…' : 'Take'}</button>
  );
  return (
    <>
      {/* 🔥 On-time streak, badge and progress to the next badge */}
      <StreakBanner s={s.onTime} />

      {/* ⭐ Requests from directors, open for my team */}
      {directorRequests.length > 0 && (
        <Panel title="⭐ Director requests" note={`${directorRequests.length} open for your team – take one`} className="director-panel" link={<Link to="/requirements?fromDirector=true" className="small">See all</Link>}>
          <div className="list">{directorRequests.map((t) => (
            <TaskRow key={t._id} t={t} meta={meta} showDept={false} detailed action={takeBtn(t)} />
          ))}</div>
        </Panel>
      )}

      <h2 className="section-title">On the clock <Link to="/time" className="small">Time Tracking</Link></h2>
      <TimeStrip t={s.timing} mine />

      <h2 className="section-title">My tasks</h2>
      <div className="tiles tabs-tiles" role="tablist">
        {STAFF_TABS.map(([k, label, cls]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tile ${cls} ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            <span className="tile-l">{label}</span><span className="tile-n">{counts[k]}</span>
          </button>
        ))}
      </div>
      <div className="dash-grid">
        <Panel title={STAFF_TABS.find(([k]) => k === tab)[1]} note={tab === 'assigned' || tab === 'progress' ? 'In priority order' : ''}>
          {list.length ? <div className="list">{list.map((t) => <TaskRow key={t._id} t={t} meta={meta} showDept={false} detailed />)}</div> : <Empty title="Nothing here" />}
        </Panel>
        <div className="stack" style={{ gap: 18 }}>
          <Panel title="Today's tasks" note="Due today or overdue">
            {s.today.length ? <div className="list">{s.today.map((t) => <TaskRow key={t._id} t={t} meta={meta} showDept={false} />)}</div> : <Empty title="Nothing due today" />}
          </Panel>
          <Panel title="Available for self-assignment" note={`${otherAvailable.length} open`}>
            {otherAvailable.length ? (
              <div className="list">{otherAvailable.map((t) => (
                <TaskRow key={t._id} t={t} meta={meta} showDept={false} action={takeBtn(t)} />
              ))}</div>
            ) : <Empty title="No other open tasks">Tasks the coordinator opens for self-assignment show up here.</Empty>}
          </Panel>
        </div>
      </div>
    </>
  );
}

/* ---------------- Requirement raiser (Marketing / Tech / Outlet / Production) ---------------- */
function RaiserView({ r, meta, user, meetings, leads, label }) {
  // Business Development's day is leads, meetings and clients. Requirements
  // are a side effect of that work, so they go below it rather than on top.
  const bd = user?.department === 'business';
  const fulfilledActions = (x) => (
    <>
      <Link to={`/requirements/${x._id}?do=usage`} className="btn sm usage-btn"><Flag size={14} /> Mark used</Link>
      <Link to={`/requirements/${x._id}?do=update`} className="btn sm ghost update-ghost"><RefreshCw size={14} /> Update</Link>
    </>
  );
  const reqStats = (
    <div className="stats">
      <Stat Link={Link} to="/requirements?mine=department&status=all" label="Requirements raised" value={r.counts.raised} />
      <Stat Link={Link} to="/requirements?mine=department&status=ongoing" label="Ongoing" value={r.counts.ongoing} tone="warn" />
      <Stat Link={Link} to="/requirements?status=fulfilled" label={r.marketing ? 'Fulfilled – ready to use' : 'Fulfilled'} value={r.counts.fulfilled} tone="good" />
      <Stat Link={Link} to="/requirements?mine=department&status=update_needed" label="Update needed" value={r.counts.updateNeeded} tone="orange" />
      <Stat Link={Link} to="/requirements?mine=department&status=task_completed" label="Completed" value={r.counts.completed} tone="blue" />
    </div>
  );
  const bdPanels = (meetings || leads) ? (
    <div className="dash-grid mt">
      <LeadPipeline l={leads} meta={meta} />
      <UpcomingMeetings m={meetings} meta={meta} />
    </div>
  ) : null;

  return (
    <>
      {bd ? (
        <>
          <Conversion l={leads} meta={meta} />
          {bdPanels}
          <h2 className="section-title">Creative work for your clients <span className="small muted">{label}</span></h2>
          {reqStats}
        </>
      ) : reqStats}

      {r.fulfilled.length > 0 && (
        <Panel title={r.marketing ? 'Fulfilled creatives – mark as used / published' : 'Fulfilled – use them, then mark used or ask for an update'} note="Green flag" className="flag-panel green">
          <RequirementList list={r.fulfilled} meta={meta} action={fulfilledActions} />
        </Panel>
      )}
      {r.updateNeeded.length > 0 && (
        <Panel title="Update needed" note="Orange flag · back with the same staff / vendor" className="flag-panel orange mt">
          <RequirementList list={r.updateNeeded} meta={meta} showTasks />
        </Panel>
      )}

      {!bd && bdPanels}

      <div className="dash-grid mt">
        <Panel title="Ongoing requirements" note="Yellow flag">
          <RequirementList list={r.ongoing} meta={meta} showTasks empty="Nothing in progress" />
        </Panel>
        <div className="stack" style={{ gap: 18 }}>
          <Panel title="Requirements raised" link={<Link to="/requirements?mine=department&status=all" className="small">See all</Link>}>
            <RequirementList list={r.raised} meta={meta} empty="No requirements yet" />
          </Panel>
          <Panel title="Completed (used)" note="Blue flag" link={r.marketing ? <Link to="/campaigns" className="small"><Megaphone size={13} /> Campaigns</Link> : null}>
            <RequirementList list={r.completed} meta={meta} empty="Nothing completed yet" />
          </Panel>
        </div>
      </div>

      <Panel title="Requirement status flow" className="mt">
        <div style={{ overflowX: 'auto' }}><StatusFlow status="" meta={meta} compact /></div>
        <p className="tiny muted" style={{ marginTop: 10 }}>
          Gray = new · blue = approved · purple = assigned · yellow = in progress · green = fulfilled · orange = update needed · blue flag = completed.
          {canRaise(user, meta) && ' When a creative is fulfilled, mark it as used (with campaign, live link and performance) or request an update.'}
        </p>
      </Panel>
    </>
  );
}

/* ---------------- External vendor ---------------- */
function VendorView({ v, meta }) {
  return (
    <>
      <div className="tiles">
        <div className="tile"><span className="tile-l">Pending</span><span className="tile-n">{v.counts.pending}</span></div>
        <div className="tile tile-yellow"><span className="tile-l">Ongoing</span><span className="tile-n">{v.counts.ongoing}</span></div>
        <div className="tile tile-orange"><span className="tile-l">Paused</span><span className="tile-n">{v.counts.paused}</span></div>
        <div className="tile tile-green"><span className="tile-l">Fulfilled</span><span className="tile-n">{v.counts.fulfilled}</span></div>
      </div>
      <Panel title="Your outsourced work" note="Open a project to start, pause or submit the Drive link">
        {v.tasks.length ? <div className="list">{v.tasks.map((t) => <TaskRow key={t._id} t={t} meta={meta} showDept={false} />)}</div> : <Empty title="No projects yet">Projects the coordinator sends you appear here.</Empty>}
      </Panel>
    </>
  );
}

const ROLE_TITLE = { director: 'Director dashboard', admin: 'Admin dashboard', coordinator: 'Coordinator dashboard' };

export default function Dashboard() {
  const { user, meta } = useAuth();
  const toast = useToast();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [taking, setTaking] = useState(null); // task id being taken (prevents double clicks)

  const period = usePeriod();
  const load = useCallback(() => api(`/dashboard?${period.qs}`).then(setD).catch((e) => setErr(e.message)), [period.qs]);
  useEffect(() => { setD(null); load(); }, [load]);

  const take = async (t) => {
    if (taking) return;
    setTaking(t._id);
    try {
      await post(`/tasks/${t._id}/self-assign`);
      toast(t.requirement?.fromDirector ? `⭐ You took ${t.code}. The director has been told` : `You took ${t.code}`);
      window.dispatchEvent(new Event('cd:notifications'));
      await load();
    } catch (e) { toast(e.message, 'err'); load(); } finally { setTaking(null); }
  };

  if (err) return <div className="error-box">{err}</div>;
  if (!d) return <Loader />;

  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const periodLabel = d.period?.label || 'Last 30 days';
  // The server resolved the dates, so the label always matches what was counted
  const rangeLabel = d.period?.from
    ? `${fmtDate(d.period.from)} – ${fmtDate(d.period.to)}`
    : 'Everything on record';
  const title = isVendor(user) ? `External vendor · ${user.company || ''}`
    : ROLE_TITLE[user.role]
      || [d.raiser && (d.raiser.marketing ? 'Marketing dashboard' : 'Requirement raiser dashboard'), d.staff && 'Staff dashboard'].filter(Boolean).join(' · ');

  return (
    <>
      <AlertPopup />
      <div className="page-head">
        <div>
          <p className="muted small">{title}{user.department ? ` · ${meta.DEPARTMENTS[user.department].label}` : ''}</p>
          <h1>{hello}, {user.name.split(' ')[0]}</h1>
        </div>
        <div className="row">
          {d.unread > 0 && <Link to="/notifications" className="btn ghost">{d.unread} unread</Link>}
          {canRaise(user, meta) && <Link to="/requirements/new" className="btn"><Plus size={18} /> {user.role === 'director' ? 'New director request' : 'Raise requirement'}</Link>}
        </div>
      </div>

      {/* One range drives every figure on the page */}
      {!isVendor(user) && <DateRange period={period} label={rangeLabel} />}

      {/* Company-wide totals and trend: only the people who run the company.
          A raiser or a staff member sees their own scoped numbers instead —
          two stat rows with the same labels and different numbers read as a bug. */}
      {isManager(user) && <ManagerView d={d} meta={meta} user={user} label={periodLabel} />}
      {isManager(user) && <Analytics qs={period.qs} />}
      {d.vendor && <VendorView v={d.vendor} meta={meta} />}
      {d.raiser && <RaiserView r={d.raiser} meta={meta} user={user} label={periodLabel} meetings={!isManager(user) ? d.meetings : null} leads={!isManager(user) ? d.leads : null} />}
      {d.staff && <div style={{ marginTop: d.raiser ? 28 : 0 }}><StaffView s={d.staff} meta={meta} onTake={take} taking={taking} /></div>}
      {!isManager(user) && !d.staff && !d.raiser && !d.vendor && <Empty title="No department set">Ask an admin to add you to a department.</Empty>}
    </>
  );
}