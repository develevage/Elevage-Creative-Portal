import { Router } from 'express';
import Requirement from '../models/Requirement.js';
import { protect, noVendor } from '../middleware/auth.js';
import { DAY } from '../utils/dates.js';
import { resolvePeriod, buckets } from '../utils/period.js';

const router = Router();
router.use(protect, noVendor);

// Dashboard analytics shown to every role: totals + last 30 days trend
router.get('/overview', async (req, res) => {
  const period = resolvePeriod(req.query);
  const b = buckets(period);
  const since = b.rows[0].start;
  const until = b.rows[b.rows.length - 1].end;
  const [byStatus, recent] = await Promise.all([
    Requirement.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Requirement.find({ $or: [{ createdAt: { $gte: since, $lte: until } }, { fulfilledAt: { $gte: since, $lte: until } }, { 'usage.at': { $gte: since, $lte: until } }, { 'updateRequests.at': { $gte: since, $lte: until } }] })
      .select('createdAt fulfilledAt usage.at updateRequests.at').lean(),
  ]);
  const s = Object.fromEntries(byStatus.map((x) => [x._id, x.n]));
  const days = b.rows.map((r) => ({ day: r.day, label: r.label, raised: 0, fulfilled: 0, completed: 0, updateNeeded: 0 }));
  const bump = (date, key) => {
    const i = b.index(date);
    if (i >= 0) days[i][key] += 1;
  };
  recent.forEach((r) => {
    bump(r.createdAt, 'raised');
    bump(r.fulfilledAt, 'fulfilled');
    bump(r.usage?.at, 'completed');
    (r.updateRequests || []).forEach((u) => bump(u.at, 'updateNeeded'));
  });
  res.json({
    counts: {
      total: Object.entries(s).filter(([k]) => k !== 'cancelled').reduce((a, [, n]) => a + n, 0),
      pending: s.new || 0,
      ongoing: (s.approved || 0) + (s.assigned || 0) + (s.in_progress || 0),
      fulfilled: s.fulfilled || 0,
      updateNeeded: s.update_needed || 0,
      completed: s.task_completed || 0,
    },
      trend: days,
    period: { preset: period.preset, label: period.label, from: period.from, to: period.to },
  });
});

export default router;