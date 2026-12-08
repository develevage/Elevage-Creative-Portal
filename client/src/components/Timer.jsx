import { useEffect, useRef, useState } from 'react';
import { Play, Pause, CheckCircle2, Clock } from 'lucide-react';
import { fmtClock, fmtDuration, liveActive, timeState } from '../utils.js';

/*
 * A ticking clock for a task.
 *
 * The server sends `timing.runningSince`, so the browser can count up on its
 * own without polling. One interval per mounted timer, cleared on unmount and
 * never started at all when the task is not running.
 */
export function useTick(active, every = 1000) {
  const [, bump] = useState(0);
  const ref = useRef();
  useEffect(() => {
    if (!active) return undefined;
    ref.current = setInterval(() => bump((n) => n + 1), every);
    return () => clearInterval(ref.current);
  }, [active, every]);
}

/** Compact chip: "2:14:09" while running, "3h 20m" once it's done. */
export default function Timer({ task, timing, showIcon = true, label }) {
  const tm = timing || task?.timing;
  const running = Boolean(tm?.running);
  useTick(running);
  if (!tm) return null;

  const state = task ? timeState(task) : (running ? 'live' : 'done');
  const ms = liveActive(tm);

  if (!tm.startedAt) {
    return (
      <span className="timer idle" title="Nobody has started this task yet">
        {showIcon && <Clock size={12} />} Not started
      </span>
    );
  }

  const Icon = running ? null : state === 'paused' ? Pause : state === 'done' ? CheckCircle2 : Play;
  return (
    <span
      className={`timer ${state}`}
      title={running ? 'Work is running right now' : state === 'paused' ? 'Paused — the clock is stopped' : 'Total hands-on time'}
    >
      {running ? <i className="tick" aria-hidden="true" /> : showIcon && Icon ? <Icon size={12} /> : null}
      {label ? `${label} ` : ''}
      {running ? fmtClock(ms) : fmtDuration(ms)}
    </span>
  );
}

/** A plain ticking duration from a fixed moment — no chip, no styling. */
export function Elapsed({ since, running = true, fallback = '—' }) {
  useTick(running && Boolean(since));
  if (!since) return <>{fallback}</>;
  return <>{fmtDuration(Date.now() - new Date(since))}</>;
}
