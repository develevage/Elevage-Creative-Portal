import { Router } from 'express';
import mongoose from 'mongoose';
import { resolvePeriod, inPeriod } from '../utils/period.js';
import Client from '../models/Client.js';
import Requirement from '../models/Requirement.js';
import Task from '../models/Task.js';
import Meeting from '../models/Meeting.js';
import User from '../models/User.js';
import { nextSeq } from '../models/Counter.js';
import { protect, noVendor, isManager } from '../middleware/auth.js';
import { notify } from '../services/notify.js';
import { CLIENT_TAGS, CLIENT_TAG_RANK, CLIENT_STAGES, FULFILLED_REQUIREMENT } from '../utils/config.js';

const router = Router();
router.use(protect, noVendor);

const fail = (res, code, message) => res.status(code).json({ message });
const valid = (id) => id && mongoose.isValidObjectId(id);
// Business Development owns the pipeline; coordinators and admins can edit too
const canManage = (u) => isManager(u) || u.department === 'business';
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const blankStats = () => ({
  requirements: { total: 0, open: 0, fulfilled: 0, completed: 0 },
  tasks: { total: 0, active: 0, completed: 0 },
});

/*
 * Requirement and task counts for every client, in two aggregates.
 *
 * Tasks have no client of their own — they belong to a requirement — so the
 * task roll-up joins through requirements. Both skip cancelled records, so a
 * cancelled requirement never counts against a client.
 */
async function statsByClient(ids = null) {
  const reqMatch = { client: { $ne: null }, status: { $ne: 'cancelled' } };
  if (ids) reqMatch.client = { $in: ids };

  const [reqRows, taskRows] = await Promise.all([
    Requirement.aggregate([
      { $match: reqMatch },
      { $group: { _id: { c: '$client', s: '$status' }, n: { $sum: 1 } } },
    ]),
    Task.aggregate([
      { $match: { status: { $ne: 'cancelled' } } },
      { $lookup: { from: 'requirements', localField: 'requirement', foreignField: '_id', as: 'r' } },
      { $unwind: '$r' },
      { $match: ids ? { 'r.client': { $in: ids } } : { 'r.client': { $ne: null } } },
      { $group: { _id: { c: '$r.client', s: '$status' }, n: { $sum: 1 } } },
    ]),
  ]);

  const by = {};

  reqRows.forEach(({ _id, n }) => {
    const k = String(_id.c);
    by[k] ||= blankStats();
    by[k].requirements.total += n;
    if (FULFILLED_REQUIREMENT.includes(_id.s)) by[k].requirements.fulfilled += n;
    else if (_id.s === 'task_completed') by[k].requirements.completed += n;
    else by[k].requirements.open += n;
  });

  taskRows.forEach(({ _id, n }) => {
    const k = String(_id.c);
    by[k] ||= blankStats();
    by[k].tasks.total += n;
    if (_id.s === 'closed') by[k].tasks.completed += n;
    else by[k].tasks.active += n;
  });

  return by;
}

/*
 * Meeting roll-up — the headline numbers for a lead, where there is no
 * requirement work yet and the only real signal is "have we been talking?".
 * Returns how many meetings have happened, when the last one was, and when
 * the next one is booked for.
 */
async function meetingsByClient(ids = null) {
  const match = { status: { $ne: 'cancelled' } };
  if (ids) match.client = { $in: ids };
  const now = new Date();

  const rows = await Meeting.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$client',
        total: { $sum: 1 },
        done: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
        upcoming: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'scheduled'] }, { $gte: ['$scheduledAt', now] }] }, 1, 0] } },
        lastAt: { $max: { $cond: [{ $lte: ['$scheduledAt', now] }, '$scheduledAt', null] } },
        nextAt: { $min: { $cond: [{ $and: [{ $eq: ['$status', 'scheduled'] }, { $gte: ['$scheduledAt', now] }] }, '$scheduledAt', null] } },
      },
    },
  ]);

  const by = {};
  rows.forEach((r) => { by[String(r._id)] = { total: r.total, done: r.done, upcoming: r.upcoming, lastAt: r.lastAt, nextAt: r.nextAt }; });
  return by;
}

export { statsByClient, meetingsByClient };

/* ---------- list ----------
 * ?stage=client (default) · lead · lost · all
 * Leads come back hottest first; clients come back busiest first.          */
router.get('/', async (req, res) => {
  const { tag, q, all, stage = 'client' } = req.query;
  const f = all === 'true' ? {} : { active: true };
  // leads are filtered by when they came in, clients by when they converted
  const period = resolvePeriod(req.query, 'all');
  if (stage !== 'all') f.stage = CLIENT_STAGES[stage] ? stage : 'client';
  Object.assign(f, inPeriod(period, f.stage === 'client' ? 'convertedAt' : 'createdAt'));
  if (tag && CLIENT_TAGS[tag]) f.tag = tag;
  if (q) f.name = new RegExp(rx(q), 'i');

  const list = await Client.find(f)
    .select('-notes')
    .populate([{ path: 'owner', select: 'name' }, { path: 'createdBy', select: 'name' }])
    .limit(500).lean();

  const ids = list.map((c) => c._id);
  const [stats, meetings] = await Promise.all([statsByClient(ids), meetingsByClient(ids)]);
  const rows = list.map((c) => ({
    ...c,
    stats: stats[String(c._id)] || blankStats(),
    meetings: meetings[String(c._id)] || { total: 0, done: 0, upcoming: 0, lastAt: null, nextAt: null },
  }));

  if (f.stage === 'lead' || stage === 'lost') {
    // A lead has no requirement work yet — rank by heat, then by who is actually being met
    rows.sort((a, b) => (CLIENT_TAG_RANK[a.tag] - CLIENT_TAG_RANK[b.tag])
      || (b.meetings.total - a.meetings.total)
      || a.name.localeCompare(b.name));
  } else {
    rows.sort((a, b) => (b.stats.requirements.total - a.stats.requirements.total)
      || a.name.localeCompare(b.name));
  }
  res.json(rows);
});

/* ---------- one record, with its requirements and meetings ---------- */
router.get('/:id', async (req, res) => {
  if (!valid(req.params.id)) return fail(res, 404, 'Not found.');
  const c = await Client.findById(req.params.id)
    .populate([
      { path: 'owner', select: 'name' }, { path: 'createdBy', select: 'name' },
      { path: 'convertedBy', select: 'name' }, { path: 'notes.user', select: 'name' },
    ])
    .lean();
  if (!c) return fail(res, 404, 'Not found.');

  const requirements = await Requirement.find({ client: c._id })
    .select('code title type usageType status performance usage department deadline priority raisedBy createdAt fulfilledAt')
    .populate('raisedBy', 'name').sort({ createdAt: -1 }).limit(200).lean();

  const meetings = await Meeting.find({ client: c._id })
    .select('code title scheduledAt durationMins mode status outcome organizer participants followUp')
    .populate([{ path: 'organizer', select: 'name' }, { path: 'participants', select: 'name' }])
    .sort({ scheduledAt: -1 }).limit(50).lean();

  const [stats, mtg] = await Promise.all([statsByClient([c._id]), meetingsByClient([c._id])]);
  res.json({
    ...c,
    requirements,
    meetings,
    stats: stats[String(c._id)] || blankStats(),
    meetingStats: mtg[String(c._id)] || { total: 0, done: 0, upcoming: 0, lastAt: null, nextAt: null },
  });
});

/* ---------- create ----------
 * Defaults to a lead. Pass stage:'client' only to add an existing client
 * straight to the book without going through the pipeline.                */
router.post('/', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can add to the pipeline.');
  const name = req.body.name?.trim();
  if (!name) return fail(res, 400, 'Give the lead a name.');
  const stage = req.body.stage === 'client' ? 'client' : 'lead';
  const tag = CLIENT_TAGS[req.body.tag] ? req.body.tag : 'warm';
  if (await Client.findOne({ name: new RegExp(`^${rx(name)}$`, 'i') })) {
    return fail(res, 400, 'Someone with that name is already in the pipeline.');
  }

  const seq = String(await nextSeq(stage === 'client' ? 'client' : 'lead')).padStart(4, '0');
  const c = await Client.create({
    code: `${stage === 'client' ? 'CLT' : 'LED'}-${seq}`,
    stage,
    name,
    contact: req.body.contact?.trim(),
    phone: req.body.phone?.trim(),
    email: req.body.email?.trim(),
    industry: req.body.industry?.trim(),
    source: req.body.source?.trim(),
    tag, tagAt: new Date(), tagBy: req.user._id,
    owner: valid(req.body.owner) ? req.body.owner : req.user._id,
    createdBy: req.user._id,
    ...(stage === 'client' ? { convertedAt: new Date(), convertedBy: req.user._id } : {}),
  });
  c.log(req.user, stage === 'client'
    ? 'Added straight to the client book'
    : `Added as a ${CLIENT_TAGS[tag].label.toLowerCase()} lead`);
  res.status(201).json(c);
});

/* ---------- edit, including re-tagging ---------- */
router.patch('/:id', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can edit the pipeline.');
  if (!valid(req.params.id)) return fail(res, 404, 'Not found.');
  const c = await Client.findById(req.params.id);
  if (!c) return fail(res, 404, 'Not found.');

  const changes = [];
  ['name', 'contact', 'phone', 'email', 'industry', 'source'].forEach((k) => {
    if (req.body[k] !== undefined && req.body[k] !== c[k]) { c[k] = req.body[k]?.trim?.() ?? req.body[k]; changes.push(k); }
  });
  if (req.body.tag && CLIENT_TAGS[req.body.tag] && req.body.tag !== c.tag) {
    changes.push(`tag ${c.tag} → ${req.body.tag}`);
    c.tag = req.body.tag; c.tagAt = new Date(); c.tagBy = req.user._id;
  }
  if (req.body.owner !== undefined) {
    c.owner = valid(req.body.owner) ? req.body.owner : null;
    changes.push('owner');
  }
  if (req.body.active !== undefined && Boolean(req.body.active) !== c.active) {
    c.active = Boolean(req.body.active);
    changes.push(c.active ? 'reactivated' : 'archived');
  }
  if (changes.length) { c.log(req.user, `Updated ${changes.join(', ')}`); await c.save(); }
  res.json(c);
});

/* ---------- move along the pipeline ----------
 * POST /clients/:id/stage  { stage: 'client' | 'lost' | 'lead', reason }
 *
 * Converting keeps the same _id, so every meeting, follow-up and note the
 * lead collected stays attached. The LED code is kept in leadCode so the
 * history still reads back.                                                */
router.post('/:id/stage', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can move the pipeline along.');
  if (!valid(req.params.id)) return fail(res, 404, 'Not found.');
  const c = await Client.findById(req.params.id);
  if (!c) return fail(res, 404, 'Not found.');

  const to = req.body.stage;
  if (!CLIENT_STAGES[to]) return fail(res, 400, `Pick one of: ${Object.keys(CLIENT_STAGES).join(', ')}.`);
  if (to === c.stage) return fail(res, 400, `Already a ${CLIENT_STAGES[to].label.toLowerCase()}.`);

  if (to === 'client') {
    // First conversion earns a CLT code; a reopened client keeps the one it had
    if (!c.convertedAt) {
      c.leadCode = c.code;
      c.code = `CLT-${String(await nextSeq('client')).padStart(4, '0')}`;
      c.convertedAt = new Date();
      c.convertedBy = req.user._id;
    }
    c.stage = 'client';
    c.lostAt = undefined; c.lostReason = undefined;
    if (req.body.reason?.trim()) c.notes.push({ user: req.user._id, text: req.body.reason.trim() });
    await c.save();
    c.log(req.user, `Converted ${c.leadCode || ''} to client ${c.code}`.replace(/\s+/g, ' ').trim());

    const managers = await User.find({ role: { $in: ['admin', 'director', 'coordinator'] }, active: true }).select('_id').lean();
    await notify(managers.map((m) => String(m._id)).filter((id) => id !== String(req.user._id)), {
      type: 'client_converted',
      title: `New client: ${c.name}`,
      message: `${req.user.name} converted ${c.leadCode ? `${c.leadCode} ` : ''}into client ${c.code}. Requirements can now be raised for them.`,
      link: `/clients?open=${c._id}`,
      actor: req.user,
    });
    return res.json(c);
  }

  if (to === 'lost') {
    const open = await Requirement.countDocuments({ client: c._id, status: { $nin: ['task_completed', 'cancelled'] } });
    if (open) return fail(res, 400, `${c.name} still has ${open} open requirement${open === 1 ? '' : 's'}. Close those first.`);
    c.stage = 'lost';
    c.lostAt = new Date();
    c.lostReason = req.body.reason?.trim() || '';
    await c.save();
    c.log(req.user, `Marked lost${c.lostReason ? ` · ${c.lostReason}` : ''}`);
    return res.json(c);
  }

  // back to 'lead' — reopening something that was written off
  if (c.convertedAt) return fail(res, 400, 'A converted client cannot go back to being a lead. Archive it instead.');
  c.stage = 'lead';
  c.lostAt = undefined; c.lostReason = undefined;
  await c.save();
  c.log(req.user, 'Reopened as a lead');
  res.json(c);
});

/* ---------- follow-up note ---------- */
router.post('/:id/notes', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can add notes.');
  const text = req.body.text?.trim();
  if (!text) return fail(res, 400, 'Write a note first.');
  if (!valid(req.params.id)) return fail(res, 404, 'Not found.');
  const c = await Client.findById(req.params.id);
  if (!c) return fail(res, 404, 'Not found.');
  c.notes.push({ user: req.user._id, text });
  await c.save();
  res.json({ message: 'Added.' });
});

export default router;