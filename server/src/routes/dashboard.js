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

/*
 * 🏢 Client analytics for the coordinator dashboard.
 *
 * Which clients bring the most work, how much of it is finished, and how the
 * lead list is split across hot / warm / cold. Requirement and task counts
 * come from the same roll-up the Clients page uses, so the numbers agree.
 */
/*
 * 🌡️ The Business Development pipeline — leads only.
 *
 * Hot/warm/cold is the headline, but a lead with no meeting booked is the one
 * that actually goes cold, so the "needsContact" list is the useful half: hot
 * and warm leads with nothing in the diary, oldest first.
 */
async function leadOverview() {
  const leads = await Client.find({ active: true, stage: 'lead' })
    .select('name code tag createdAt owner').populate('owner', 'name')
    .sort({ createdAt: 1 }).lean();

  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const converted = await Client.countDocuments({ stage: 'client', convertedAt: { $gte: monthAgo } });
  if (!leads.length) {
    return { needsContact: [], counts: { total: 0, hot: 0, warm: 0, cold: 0, noMeeting: 0, convertedThisMonth: converted } };
  }

  const mtg = await meetingsByClient(leads.map((l) => l._id));
  const rows = leads.map((l) => ({ ...l, meetings: mtg[String(l._id)] || { total: 0, done: 0, upcoming: 0, lastAt: null, nextAt: null } }));
  const quiet = rows.filter((l) => !l.meetings.upcoming);

  return {
    needsContact: quiet.filter((l) => l.tag !== 'cold').slice(0, 6),
    counts: {
      total: rows.length,
      hot: rows.filter((l) => l.tag === 'hot').length,
      warm: rows.filter((l) => l.tag === 'warm').length,
      cold: rows.filter((l) => l.tag === 'cold').length,
      noMeeting: quiet.length,
      convertedThisMonth: converted,
    },
  };
}

async function clientOverview() {
    const clients = await Client.find({ active: true, stage: 'client' }).select('name code tag').lean();
  if (!clients.length) return { top: [], counts: { total: 0, hot: 0, warm: 0, cold: 0 }, totals: { requirements: 0, completed: 0, tasksCompleted: 0 } };

  const stats = await statsByClient(clients.map((c) => c._id));
  const rows = clients.map((c) => ({ ...c, stats: stats[String(c._id)] || null }))
    .filter((c) => c.stats)
    .sort((a, b) => b.stats.requirements.total - a.stats.requirements.total);

  return {
    // busiest clients first — "which client had the most requirements"
    top: rows.slice(0, 6),
      counts: {
      total: clients.length,
      withWork: rows.length,
    },
    totals: {
      requirements: rows.reduce((n, c) => n + c.stats.requirements.total, 0),
      completed: rows.reduce((n, c) => n + c.stats.requirements.completed + c.stats.requirements.fulfilled, 0),
      tasksCompleted: rows.reduce((n, c) => n + c.stats.tasks.completed, 0),
    },
  };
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
  const out = { unread: await Notification.countDocuments({ user: u._id, read: false }) };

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
           clients: await clientOverview(),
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
  if (!isManager(u) && u.department === 'business') out.leads = await leadOverview();

  res.json(out);
});

export default router;