import { Router } from 'express';
import Requirement from '../models/Requirement.js';
import Task from '../models/Task.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { protect, isManager, isAdmin, isWorker, isVendor, canRaise } from '../middleware/auth.js';
import { DEPARTMENTS, WORK_DEPARTMENTS, ACTIVE_TASK, OPEN_REQUIREMENT, FULFILLED_REQUIREMENT, PRIORITIES } from '../utils/config.js';
import { endOfToday } from '../utils/dates.js';
import { annotateQueues } from '../services/ordering.js';
import { funnelSort } from './tasks.js';
import { onTimeStats } from '../services/streaks.js';
import { annotateTiming, avgMs } from '../services/timing.js';
import Client from '../models/Client.js';
import Meeting from '../models/Meeting.js';
import { statsByClient, meetingsByClient } from './clients.js';
import { resolvePeriod, inPeriod, inPrev, buckets } from '../utils/period.js';

const router = Router();
router.use(protect);

// fromDirector lets the client show the ⭐ Director request badge and panels
const TASK_POP = [
  { path: 'requirement', select: 'code title type usageType department status campaign performance raisedBy fromDirector', populate: [{ path: 'campaign', select: 'name' }, { path: 'raisedBy', select: 'name department' }] },
  { path: 'assignee', select: 'name department' },
  { path: 'vendor.user', select: 'name company' },
];
const TASK_FIELDS = '-activity -comments';
const REQ_FIELDS = 'code title type usageType department priority deadline status readyToFulfill raisedBy createdAt fulfilledAt usage updateCount updateRequests sourcing campaign client performance fromDirector targetDepartments';
const REQ_POP = [{ path: 'raisedBy', select: 'name' }, { path: 'campaign', select: 'name' }, { path: 'client', select: 'name code tag' }];

/*
 * ⏱ Timeframe overview for the coordinator dashboard.
 * `live` is drawn from the tasks already loaded; the averages come from
 * everything delivered this month, so the numbers settle down over time.
 */
async function timingOverview(monthStart, liveTasks) {
  const delivered = await Task.find({ submittedAt: { $gte: monthStart } })
    .select('createdAt assignedAt firstStartedAt startedAt sessions activeMs submittedAt closedAt deadline')
    .lean();
  annotateTiming(delivered);
  const running = liveTasks.filter((t) => t.timing?.running);
  return {
    runningNow: running.length,
    notStarted: liveTasks.filter((t) => !t.timing?.startedAt && ACTIVE_TASK.includes(t.status)).length,
    pausedNow: liveTasks.filter((t) => t.status === 'paused').length,
    longestRunning: running.length
      ? running.reduce((a, b) => ((a.timing.activeMs || 0) > (b.timing.activeMs || 0) ? a : b))
      : null,
    deliveredThisMonth: delivered.length,
    avgWaitToStart: avgMs(delivered.map((t) => t.timing.waitToStartMs)),
    avgActive: avgMs(delivered.map((t) => t.timing.activeMs)),
    avgTurnaround: avgMs(delivered.map((t) => t.timing.turnaroundMs)),
  };
}

/*
 * 📅 The meetings a person needs to know about: the ones they are organising
 * or attending, soonest first. Managers also get everything else coming up,
 * so a coordinator can see the week across the whole team.
 */
async function upcomingMeetings(u, manager) {
  const from = new Date(Date.now() - 2 * 3600000); // a meeting running right now still counts
  const mine = await Meeting.find({
    status: 'scheduled', scheduledAt: { $gte: from },
    $or: [{ organizer: u._id }, { participants: u._id }],
  })
    .select('code title scheduledAt durationMins mode location status client organizer participants')
    .populate([{ path: 'client', select: 'name tag' }, { path: 'organizer', select: 'name' }, { path: 'participants', select: 'name' }])
    .sort({ scheduledAt: 1 }).limit(8).lean();

  const out = { mine, team: [], counts: { mine: mine.length, team: 0 } };
  if (manager) {
    const ids = mine.map((m) => m._id);
    out.team = await Meeting.find({ status: 'scheduled', scheduledAt: { $gte: from }, _id: { $nin: ids } })
      .select('code title scheduledAt durationMins mode client organizer')
      .populate([{ path: 'client', select: 'name tag' }, { path: 'organizer', select: 'name' }])
      .sort({ scheduledAt: 1 }).limit(8).lean();
    out.counts.team = out.team.length;
    out.counts.needMinutes = await Meeting.countDocuments({ status: 'scheduled', scheduledAt: { $lt: from } });
  } else {
    out.counts.needMinutes = await Meeting.countDocuments({
      status: 'scheduled', scheduledAt: { $lt: from },
      $or: [{ organizer: u._id }, { participants: u._id }],
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Analytics. Everything below takes the resolved period so the whole
 * dashboard moves together when the date filter changes.
 * ------------------------------------------------------------------ */

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
const delta = (now, before) => (before ? Math.round(((now - before) / before) * 100) : (now ? 100 : 0));

/*
 * 📊 The requirement funnel over the period: what came in, what went out,
 * and how much of what came in has actually been delivered.
 */
async function pipelineOverview(period) {
  const [raised, prevRaised, delivered, prevDelivered, cancelled, openNow, rows] = await Promise.all([
    Requirement.countDocuments({ ...inPeriod(period, 'createdAt'), status: { $ne: 'cancelled' } }),
    Requirement.countDocuments({ ...inPrev(period, 'createdAt'), status: { $ne: 'cancelled' } }),
    Requirement.countDocuments(inPeriod(period, 'fulfilledAt')),
    Requirement.countDocuments(inPrev(period, 'fulfilledAt')),
    Requirement.countDocuments({ ...inPeriod(period, 'createdAt'), status: 'cancelled' }),
    Requirement.countDocuments({ status: { $in: OPEN_REQUIREMENT } }),
    Requirement.aggregate([
      { $match: { ...inPeriod(period, 'createdAt'), status: { $ne: 'cancelled' } } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const done = (by.fulfilled || 0) + (by.task_completed || 0);
  return {
    raised, delivered, cancelled, openNow,
    deliveredOfRaised: done,
    completionRate: pct(done, raised),
    change: { raised: delta(raised, prevRaised), delivered: delta(delivered, prevDelivered) },
    stages: [
      { key: 'new', label: 'Waiting for review', n: by.new || 0 },
      { key: 'approved', label: 'Approved, to assign', n: by.approved || 0 },
      { key: 'working', label: 'Being worked on', n: (by.assigned || 0) + (by.in_progress || 0) },
      { key: 'update_needed', label: 'Changes requested', n: by.update_needed || 0 },
      { key: 'done', label: 'Delivered', n: done },
    ],
  };
}

/*
 * 🌡️ The Business Development pipeline.
 *
 * Two halves that answer different questions. The counts are point-in-time —
 * how the live lead list splits today. Everything under `period` is movement:
 * what came in, what converted, and how warm those leads were when they did.
 *
 * A caveat worth knowing: the hot/warm/cold split of conversions reads the
 * client's current tag, which is whatever it was at conversion unless somebody
 * edits it afterwards. We do not snapshot the tag at the moment of conversion.
 */
async function leadOverview(period) {
  const [live, added, prevAdded, convertedRows, prevConverted, lost, sources, speed] = await Promise.all([
    Client.find({ active: true, stage: 'lead' })
      .select('name code tag createdAt owner').populate('owner', 'name').sort({ createdAt: 1 }).lean(),
    Client.countDocuments({ ...inPeriod(period, 'createdAt') }),
    Client.countDocuments({ ...inPrev(period, 'createdAt') }),
    Client.aggregate([
      { $match: { stage: 'client', ...inPeriod(period, 'convertedAt') } },
      { $group: { _id: '$tag', n: { $sum: 1 } } },
    ]),
    Client.countDocuments({ stage: 'client', ...inPrev(period, 'convertedAt') }),
    Client.countDocuments({ stage: 'lost', ...inPeriod(period, 'lostAt') }),
    Client.aggregate([
      { $match: { ...inPeriod(period, 'createdAt'), source: { $nin: [null, ''] } } },
      { $group: { _id: '$source', n: { $sum: 1 } } },
      { $sort: { n: -1 } }, { $limit: 5 },
    ]),
    Client.aggregate([
      { $match: { stage: 'client', convertedAt: { $ne: null }, ...inPeriod(period, 'convertedAt') } },
      { $project: { d: { $subtract: ['$convertedAt', '$createdAt'] } } },
      { $group: { _id: null, avg: { $avg: '$d' } } },
    ]),
  ]);

  const byTag = Object.fromEntries(convertedRows.map((r) => [r._id, r.n]));
  const converted = convertedRows.reduce((a, r) => a + r.n, 0);

  const mtg = live.length ? await meetingsByClient(live.map((l) => l._id)) : {};
  const rows = live.map((l) => ({ ...l, meetings: mtg[String(l._id)] || { total: 0, done: 0, upcoming: 0, lastAt: null, nextAt: null } }));
  const quiet = rows.filter((l) => !l.meetings.upcoming);

  return {
    needsContact: quiet.filter((l) => l.tag !== 'cold').slice(0, 6),
    counts: {
      total: rows.length,
      hot: rows.filter((l) => l.tag === 'hot').length,
      warm: rows.filter((l) => l.tag === 'warm').length,
      cold: rows.filter((l) => l.tag === 'cold').length,
      noMeeting: quiet.length,
    },
    period: {
      added, lost, converted,
      convertedByTag: { hot: byTag.hot || 0, warm: byTag.warm || 0, cold: byTag.cold || 0 },
      conversionRate: pct(converted, converted + lost),
      avgDaysToConvert: speed[0]?.avg ? Math.round(speed[0].avg / 86400000) : null,
      change: { added: delta(added, prevAdded), converted: delta(converted, prevConverted) },
      sources: sources.map((s) => ({ source: s._id, n: s.n })),
    },
  };
}

/*
 * 🏢 Clients: who brings the most work, and how much of it landed in this period.
 */
async function clientOverview(period) {
  const clients = await Client.find({ active: true, stage: 'client' }).select('name code tag convertedAt').lean();
  const newly = clients.filter((c) => c.convertedAt && (!period.from || (c.convertedAt >= period.from && c.convertedAt <= period.to))).length;
  if (!clients.length) {
    return { top: [], counts: { total: 0, withWork: 0, newThisPeriod: 0 }, totals: { requirements: 0, completed: 0, tasksCompleted: 0 } };
  }

  const ids = clients.map((c) => c._id);
  const [stats, periodRows] = await Promise.all([
    statsByClient(ids),
    Requirement.aggregate([
      { $match: { client: { $in: ids }, status: { $ne: 'cancelled' }, ...inPeriod(period, 'createdAt') } },
      { $group: { _id: '$client', n: { $sum: 1 } } },
    ]),
  ]);
  const inRange = Object.fromEntries(periodRows.map((r) => [String(r._id), r.n]));

  const rows = clients
    .map((c) => ({ ...c, stats: stats[String(c._id)] || null, raisedThisPeriod: inRange[String(c._id)] || 0 }))
    .filter((c) => c.stats);

  const totals = rows.reduce((a, c) => ({
    requirements: a.requirements + c.stats.requirements.total,
    completed: a.completed + c.stats.requirements.completed + c.stats.requirements.fulfilled,
    tasksCompleted: a.tasksCompleted + c.stats.tasks.completed,
  }), { requirements: 0, completed: 0, tasksCompleted: 0 });

  rows.sort((a, b) => (b.raisedThisPeriod - a.raisedThisPeriod) || (b.stats.requirements.total - a.stats.requirements.total));
  return {
    top: rows.slice(0, 6),
    counts: { total: clients.length, withWork: rows.length, newThisPeriod: newly },
    totals,
  };
}

/*
 * 🏭 How each delivery department is doing over the period — the numbers
 * behind the workload chart. Closed counts are period work; active and
 * overdue are where things stand right now.
 */
async function departmentLoad(period, activeTasks, now) {
  const closed = await Task.aggregate([
    { $match: { status: 'closed', ...inPeriod(period, 'closedAt') } },
    { $group: { _id: '$department', n: { $sum: 1 }, active: { $avg: '$activeMs' } } },
  ]);
  const by = Object.fromEntries(closed.map((r) => [r._id, r]));

  return WORK_DEPARTMENTS.map((key) => {
    const mine = activeTasks.filter((t) => t.department === key && t.sourcing !== 'outsourced');
    return {
      key,
      label: DEPARTMENTS[key]?.label || key,
      closed: by[key]?.n || 0,
      avgActiveMs: by[key]?.active ? Math.round(by[key].active) : null,
      active: mine.length,
      unassigned: mine.filter((t) => !t.assignee).length,
      overdue: mine.filter((t) => t.deadline && new Date(t.deadline) < now).length,
    };
  });
}

/*
 * 📈 One series per thing worth watching, bucketed by day or week depending
 * on how long the period is.
 */
async function deliveryTrend(period) {
  const b = buckets(period);
  const from = b.rows[0]?.start;
  const to = b.rows[b.rows.length - 1]?.end;
  if (!from) return [];

  const [reqs, tasks, leads] = await Promise.all([
    Requirement.find({ $or: [{ createdAt: { $gte: from, $lte: to } }, { fulfilledAt: { $gte: from, $lte: to } }] })
      .select('createdAt fulfilledAt status').lean(),
    Task.find({ status: 'closed', closedAt: { $gte: from, $lte: to } }).select('closedAt').lean(),
    Client.find({ $or: [{ createdAt: { $gte: from, $lte: to } }, { convertedAt: { $gte: from, $lte: to } }] })
      .select('createdAt convertedAt stage').lean(),
  ]);

  const bump = (date, key) => { const i = b.index(date); if (i >= 0) b.rows[i][key] += 1; };
  reqs.forEach((r) => { if (r.status !== 'cancelled') bump(r.createdAt, 'raised'); bump(r.fulfilledAt, 'delivered'); });
  tasks.forEach((t) => bump(t.closedAt, 'closed'));
  leads.forEach((c) => { bump(c.createdAt, 'leads'); if (c.stage === 'client') bump(c.convertedAt, 'converted'); });

  return b.rows.map(({ start, end, ...r }) => r);
}

/*
 * 👤 Who is free right now.
 *
 * "Free" means no active internal task assigned — nothing open, assigned,
 * in progress or paused. `freeSince` is when they closed their last task, so
 * the dashboard can say "free for 2 days" rather than just "free", which is
 * what tells a coordinator who has been idle longest.
 */
async function teamAvailability(staff, internal, now) {
  const lastClosed = await Task.aggregate([
    { $match: { status: 'closed', assignee: { $ne: null } } },
    { $group: { _id: '$assignee', at: { $max: '$closedAt' } } },
  ]);
  const closedBy = Object.fromEntries(lastClosed.map((x) => [String(x._id), x.at]));

  const rows = staff.map((p) => {
    const mine = internal.filter((t) => String(t.assignee?._id) === String(p._id));
    return {
      user: p,
      active: mine.length,
      running: mine.filter((t) => t.status === 'in_progress').length,
      paused: mine.filter((t) => t.status === 'paused').length,
      notStarted: mine.filter((t) => t.status === 'assigned').length,
      overdue: mine.filter((t) => t.deadline && new Date(t.deadline) < now).length,
      free: mine.length === 0,
      freeSince: mine.length === 0 ? closedBy[String(p._id)] || null : null,
    };
  });

  const free = rows.filter((r) => r.free)
    // longest idle first — those are the people to give work to
    .sort((a, b) => new Date(a.freeSince || 0) - new Date(b.freeSince || 0));
  const busy = rows.filter((r) => !r.free).sort((a, b) => b.active - a.active);
  return {
    free, busy,
    byDepartment: Object.fromEntries(WORK_DEPARTMENTS.map((d) => [d, free.filter((r) => r.user.department === d).length])),
    counts: { free: free.length, busy: busy.length, total: rows.length },
  };
}

async function withTaskSummary(list) {
  const tasks = await Task.find({ requirement: { $in: list.map((r) => r._id) } }).select('requirement status assignee department sourcing vendor.name').populate('assignee', 'name').lean();
  const by = {};
  tasks.forEach((t) => { (by[t.requirement] ||= []).push(t); });
  return list.map((r) => ({ ...r, tasks: by[r._id] || [] }));
}

router.get('/', async (req, res) => {
  const u = req.user;
  const now = new Date();
  const eod = endOfToday();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  // ?preset=30d, or ?from=YYYY-MM-DD&to=YYYY-MM-DD - drives every figure below
  const period = resolvePeriod(req.query);
  const out = {
    unread: await Notification.countDocuments({ user: u._id, read: false }),
    period: { preset: period.preset, label: period.label, from: period.from, to: period.to, days: period.days },
  };

  /* ---------- External vendor: only their outsourced work ---------- */
  if (isVendor(u)) {
    const mine = await Task.find({ 'vendor.user': u._id, status: { $ne: 'cancelled' } }).select(TASK_FIELDS).populate(TASK_POP).sort({ deadline: 1 }).lean();
    annotateTiming(mine);
    out.vendor = {
      tasks: mine,
      counts: {
        pending: mine.filter((t) => ['open', 'assigned'].includes(t.status)).length,
        ongoing: mine.filter((t) => t.status === 'in_progress').length,
        paused: mine.filter((t) => t.status === 'paused').length,
        fulfilled: mine.filter((t) => ['completed', 'closed'].includes(t.status)).length,
      },
    };
    return res.json(out);
  }

  /* ---------- Director / Admin / Coordinator ---------- */
  if (isManager(u)) {
    const [reqs, active, review, usageUpdates, closedThisMonth, usedThisMonth, staff] = await Promise.all([
      Requirement.find({ status: { $in: OPEN_REQUIREMENT } }).select(REQ_FIELDS).populate(REQ_POP).sort({ createdAt: -1 }).lean(),
      Task.find({ status: { $in: ACTIVE_TASK } }).select(TASK_FIELDS).populate(TASK_POP).lean(),
      Task.find({ status: 'completed' }).select(TASK_FIELDS).populate(TASK_POP).sort({ submittedAt: 1 }).lean(),
      Requirement.find({ status: 'task_completed' }).select(REQ_FIELDS).populate([...REQ_POP, { path: 'usage.by', select: 'name' }]).sort({ 'usage.at': -1 }).limit(8).lean(),
      Task.countDocuments({ status: 'closed', closedAt: { $gte: monthStart } }),
      Requirement.countDocuments({ status: 'task_completed', 'usage.at': { $gte: monthStart } }),
      // every working department, so a new one (Content Creator) appears without a code change
      User.find({ role: 'staff', active: true, department: { $in: WORK_DEPARTMENTS } }).select('name department').sort({ department: 1, name: 1 }).lean(),
    ]);
    active.sort(funnelSort);
    annotateTiming(active); annotateTiming(review);
    const internal = active.filter((t) => t.sourcing !== 'outsourced');
    const outsourced = active.filter((t) => t.sourcing === 'outsourced');
    const overdue = active.filter((t) => t.deadline && new Date(t.deadline) < now);
    // ⭐ Director requests that nobody has taken yet
    const directorWaiting = internal.filter((t) => t.status === 'open' && t.requirement?.fromDirector);

    // Per-staff queue summary for the Priority Funnel
    const queues = staff.map((p) => {
      const mine = internal.filter((t) => String(t.assignee?._id) === String(p._id));
      return {
        user: p,
        ...Object.fromEntries(PRIORITIES.map((pr) => [pr, mine.filter((t) => t.priority === pr).length])),
        total: mine.length,
        overdue: mine.filter((t) => t.deadline && new Date(t.deadline) < now).length,
      };
    });
    const unassigned = Object.fromEntries(WORK_DEPARTMENTS.map((d) => [d, internal.filter((t) => !t.assignee && t.department === d).length]));

    const byDepartment = Object.entries(DEPARTMENTS).map(([key, d]) => {
      const row = { key, label: d.label, raises: d.raises, works: d.works, requirementsOpen: reqs.filter((r) => r.department === key).length };
      if (d.works) {
        const mine = internal.filter((t) => t.department === key);
        row.tasks = {
          open: mine.filter((t) => t.status === 'open').length,
          assigned: mine.filter((t) => t.status === 'assigned').length,
          in_progress: mine.filter((t) => t.status === 'in_progress').length,
          review: review.filter((t) => t.department === key && t.sourcing !== 'outsourced').length,
          overdue: mine.filter((t) => t.deadline && new Date(t.deadline) < now).length,
        };
      }
      return row;
    });

    Object.assign(out, {
      counts: {
        pendingReview: reqs.filter((r) => r.status === 'new').length,
        toAssign: reqs.filter((r) => r.status === 'approved').length,
        readyToFulfill: reqs.filter((r) => r.readyToFulfill).length,
        updateRequests: reqs.filter((r) => r.status === 'update_needed').length,
        unassigned: internal.filter((t) => t.status === 'open').length,
        awaitingReview: review.length,
        conflicts: active.filter((t) => t.conflict?.active).length,
        overdue: overdue.length,
        outsourcedActive: outsourced.length,
        directorWaiting: directorWaiting.length,
        closedThisMonth,
        usedThisMonth,
      },
      pendingReview: reqs.filter((r) => r.status === 'new').slice(0, 10),
      toAssign: reqs.filter((r) => r.status === 'approved').slice(0, 10),
      readyToFulfill: reqs.filter((r) => r.readyToFulfill),
      updateRequests: reqs.filter((r) => r.status === 'update_needed'),
      usageUpdates,
      queues,
      unassignedCounts: unassigned,
      outsourced: {
        tasks: outsourced.slice(0, 8),
        counts: {
          pending: outsourced.filter((t) => ['open', 'assigned'].includes(t.status)).length,
          ongoing: outsourced.filter((t) => t.status === 'in_progress').length,
          paused: outsourced.filter((t) => t.status === 'paused').length,
          fulfilled: review.filter((t) => t.sourcing === 'outsourced').length,
        },
      },
      directorWaiting,
      // ⏱ Timeframe at a glance: what is on the clock right now, and how the
      // team has been performing on "picked up → started → delivered".
      timing: await timingOverview(monthStart, internal),
      // 👤 Who has no task assigned right now
      availability: await teamAvailability(staff, internal, now),
      // 🏢 Client analytics: busiest clients and the hot/warm/cold split
      clients: await clientOverview(period),
      leads: await leadOverview(period),
      pipeline: await pipelineOverview(period),
      departments: await departmentLoad(period, active, now),
      trend: await deliveryTrend(period),
      // 📅 Meetings coming up, mine and the team's
      meetings: await upcomingMeetings(u, true),
      conflicts: active.filter((t) => t.conflict?.active),
      today: active.filter((t) => t.deadline && new Date(t.deadline) <= eod),
      pendingTaskReview: review.slice(0, 15),
      byDepartment,
    });
    if (isAdmin(u)) {
      const users = await User.aggregate([{ $match: { active: true } }, { $group: { _id: '$role', n: { $sum: 1 } } }]);
      out.users = Object.fromEntries(users.map((x) => [x._id, x.n]));
    }
  }

  /* ---------- Staff (Content Creator / Creative / Production): every task of theirs, client splits into tabs ---------- */
  if (isWorker(u)) {
    const [mine, closed, available] = await Promise.all([
      Task.find({ assignee: u._id, sourcing: { $ne: 'outsourced' }, status: { $in: [...ACTIVE_TASK, 'completed'] } }).select(TASK_FIELDS).populate(TASK_POP).lean(),
      Task.find({ assignee: u._id, status: 'closed' }).select(TASK_FIELDS).populate(TASK_POP).sort({ closedAt: -1 }).limit(40).lean(),
      Task.find({ department: u.department, sourcing: { $ne: 'outsourced' }, status: 'open', allowSelfAssign: true, assignee: null }).select(TASK_FIELDS).populate(TASK_POP).lean(),
    ]);
    mine.sort(funnelSort); available.sort(funnelSort);
    await annotateQueues([...mine, ...available]);
    annotateTiming([...mine, ...available, ...closed]);
    out.staff = {
      tasks: [...mine, ...closed],
      available,
      directorRequests: available.filter((t) => t.requirement?.fromDirector), // ⭐ open for my team
      today: mine.filter((t) => ACTIVE_TASK.includes(t.status) && t.deadline && new Date(t.deadline) <= eod),
      closedThisMonth: closed.filter((t) => t.closedAt && new Date(t.closedAt) >= monthStart).length,
      // ⏱ My own clock: what is running now and how long my work usually takes
      timing: {
        running: mine.filter((t) => t.timing?.running).length,
        runningSince: mine.find((t) => t.timing?.running)?.timing?.runningSince || null,
        notStarted: mine.filter((t) => !t.timing?.startedAt && ACTIVE_TASK.includes(t.status)).length,
        activeToday: mine.filter((t) => t.timing?.running).reduce((sum, t) => sum + (t.timing.activeMs || 0), 0),
        avgActive: avgMs(closed.map((t) => t.timing?.activeMs)),
        avgWaitToStart: avgMs(closed.map((t) => t.timing?.waitToStartMs)),
      },
      onTime: await onTimeStats(u._id), // streak, best, this month, badge
    };
  }

  /* ---------- Requirement raiser (Marketing / Tech / Outlet / Production) ---------- */
  if (!isManager(u) && canRaise(u)) {
    const marketing = u.department === 'marketing';
    const list = await Requirement.find({ department: u.department, status: { $ne: 'cancelled' } })
      .select(REQ_FIELDS).populate(REQ_POP).sort({ createdAt: -1 }).limit(80).lean();
    // Marketing marks usage for every fulfilled creative, not only its own
    const fulfilledAll = marketing
      ? await Requirement.find({ status: { $in: FULFILLED_REQUIREMENT } }).select(REQ_FIELDS).populate(REQ_POP).sort({ fulfilledAt: -1 }).lean()
      : null;
    const rows = await withTaskSummary(list);
    const fulfilled = fulfilledAll || rows.filter((r) => FULFILLED_REQUIREMENT.includes(r.status));
    const ongoing = rows.filter((r) => OPEN_REQUIREMENT.includes(r.status) && r.status !== 'update_needed');
    out.raiser = {
      marketing,
      raised: rows.slice(0, 12),
      ongoing,
      fulfilled,
      updateNeeded: rows.filter((r) => r.status === 'update_needed'),
      completed: rows.filter((r) => r.status === 'task_completed').slice(0, 12),
      counts: {
        raised: rows.length,
        ongoing: ongoing.length,
        fulfilled: fulfilled.length,
        updateNeeded: rows.filter((r) => r.status === 'update_needed').length,
        completed: rows.filter((r) => r.status === 'task_completed').length,
      },
    };
  }

  // 📅 Meetings for anyone who is not a manager (BD, staff, raisers)
  if (!isManager(u)) out.meetings = await upcomingMeetings(u, false);
  // Business Development sees its own pipeline on the dashboard too
  if (!isManager(u) && u.department === 'business') out.leads = await leadOverview(period);

  res.json(out);
});

export default router;