import { Timer as TimerIcon } from 'lucide-react';
import { useTick } from './Timer.jsx';
import { fmtClock, fmtDuration, fmtMoment, liveActive } from '../utils.js';

/*
 * The timeframe of one task, from the moment it was raised to the moment it
 * was delivered. The big number at the top is the live clock when work is
 * running; the cells below break the journey into its parts:
 *
 *   raised → assigned → STARTED → delivered → closed
 *            waiting     working     review
 */
export default function TimeFrame({ t }) {
  const tm = t.timing;
  useTick(Boolean(tm?.running));
  if (!tm) return null;

  const running = tm.running;
  const finished = Boolean(tm.submittedAt || tm.closedAt);
  const active = liveActive(tm);
  const sessions = (t.sessions || []).filter((s) => s.start);

  const tone = running ? 'is-live' : finished ? 'is-done' : tm.startedAt ? '' : 'is-idle';
  const headline = running
    ? 'Running now'
    : !tm.startedAt
      ? 'Not started yet'
      : finished ? 'Total working time' : 'Worked so far (paused)';

  return (
    <section className="panel timeframe">
      <h2 className="row" style={{ gap: 8, marginBottom: 12 }}><TimerIcon size={18} /> Timeframe</h2>

      <div className={`tf-hero ${tone}`}>
        <span className="tf-clock">{running ? fmtClock(active) : tm.startedAt ? fmtDuration(active) : '—'}</span>
        <span className="tf-label">
          {headline}
          {tm.startedAt && <> · started {fmtMoment(tm.startedAt)}</>}
          {tm.submittedAt && <> · finished {fmtMoment(tm.submittedAt)}</>}
        </span>
      </div>

      <div className="tf-grid">
        <div className="tf-cell">
          <span className="n">{tm.assignedAt ? fmtMoment(tm.assignedAt).replace(/, /, ' · ') : '—'}</span>
          <span className="l">Picked up</span>
        </div>
        <div className="tf-cell accent">
          <span className="n">{tm.startedAt ? fmtMoment(tm.startedAt).replace(/, /, ' · ') : 'Not yet'}</span>
          <span className="l">Work started</span>
        </div>
        <div className={`tf-cell ${finished ? 'accent' : ''}`}>
          <span className="n">
            {tm.submittedAt ? fmtMoment(tm.submittedAt).replace(/, /, ' · ') : running ? 'Still running' : 'Not yet'}
          </span>
          <span className="l">Work finished</span>
        </div>
        {tm.closedAt && (
          <div className="tf-cell">
            <span className="n">{fmtMoment(tm.closedAt).replace(/, /, ' · ')}</span>
            <span className="l">Closed by review</span>
          </div>
        )}
        <div className="tf-cell">
          <span className="n">{fmtDuration(tm.waitToStartMs)}</span>
          <span className="l">Waited before starting</span>
        </div>
        <div className="tf-cell">
          <span className="n">{fmtDuration(active)}</span>
          <span className="l">Hands-on time</span>
        </div>
        {tm.pausedMs > 60000 && (
          <div className="tf-cell">
            <span className="n">{fmtDuration(tm.pausedMs)}</span>
            <span className="l">Idle inside the run</span>
          </div>
        )}
        {finished && (
          <>
            <div className="tf-cell">
              <span className="n">{fmtDuration(tm.runMs)}</span>
              <span className="l">Start to delivery</span>
            </div>
            <div className="tf-cell">
              <span className="n">{fmtDuration(tm.turnaroundMs)}</span>
              <span className="l">Raised to delivered</span>
            </div>
          </>
        )}
        {tm.deadline && (
          <div className={`tf-cell ${tm.overBy > 0 || tm.lateNow ? 'late' : finished ? 'good' : ''}`}>
            <span className="n">
              {tm.overBy === null
                ? (tm.lateNow ? `${fmtDuration(Date.now() - new Date(tm.deadline))} over` : fmtDuration(new Date(tm.deadline) - Date.now()))
                : tm.overBy > 0 ? `${fmtDuration(tm.overBy)} late` : `${fmtDuration(-tm.overBy)} early`}
            </span>
            <span className="l">{tm.overBy === null ? (tm.lateNow ? 'Past the deadline' : 'Left on the deadline') : 'Against the deadline'}</span>
          </div>
        )}
        {tm.reviewMs !== null && (
          <div className="tf-cell">
            <span className="n">{fmtDuration(tm.reviewMs)}</span>
            <span className="l">Waiting for review</span>
          </div>
        )}
      </div>

      {sessions.length > 0 && (
        <ul className="tf-sessions">
          {sessions.map((s, i) => {
            const open = !s.end;
            const spent = (open ? Date.now() : new Date(s.end)) - new Date(s.start);
            return (
              <li key={i} className={open ? 'open' : ''}>
                <span className="num">{i + 1}</span>
                <span>
                  {fmtMoment(s.start)} → {open ? <b>running</b> : fmtMoment(s.end)}
                </span>
                <span className="dur">{open ? fmtClock(spent) : fmtDuration(spent)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {sessions.length > 1 && (
        <p className="tiny muted" style={{ marginTop: 8 }}>
          {sessions.length} work sessions. Pausing stops the clock, so the hands-on time leaves out the gaps.
        </p>
      )}
    </section>
  );
}