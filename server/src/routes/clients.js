import { Router } from 'express';
import mongoose from 'mongoose';
import Client from '../models/Client.js';
import Requirement from '../models/Requirement.js';
import Task from '../models/Task.js';
import Meeting from '../models/Meeting.js';
import { nextSeq } from '../models/Counter.js';
import { protect, noVendor, isManager } from '../middleware/auth.js';
import { CLIENT_TAGS, CLIENT_TAG_RANK, FULFILLED_REQUIREMENT } from '../utils/config.js';

const router = Router();
router.use(protect, noVendor);

const fail = (res, code, message) => res.status(code).json({ message });
// Business Development owns the client list; coordinators and admins can edit too
const canManage = (u) => isManager(u) || u.department === 'business';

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
  const blank = () => ({
    requirements: { total: 0, open: 0, fulfilled: 0, completed: 0 },
    tasks: { total: 0, active: 0, completed: 0 },
  });

  reqRows.forEach(({ _id, n }) => {
    const k = String(_id.c);
    by[k] ||= blank();
    by[k].requirements.total += n;
    if (FULFILLED_REQUIREMENT.includes(_id.s)) by[k].requirements.fulfilled += n;
    else if (_id.s === 'task_completed') by[k].requirements.completed += n;
    else by[k].requirements.open += n;
  });

  taskRows.forEach(({ _id, n }) => {
    const k = String(_id.c);
    by[k] ||= blank();
    by[k].tasks.total += n;
    if (_id.s === 'closed') by[k].tasks.completed += n;
    else by[k].tasks.active += n;
  });

  return by;
}
export { statsByClient };

/* ---------- list, with the per-client analytics attached ---------- */
router.get('/', async (req, res) => {
  const { tag, q, all } = req.query;
  const f = all === 'true' ? {} : { active: true };
  if (tag && CLIENT_TAGS[tag]) f.tag = tag;
  if (q) f.name = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

  const list = await Client.find(f)
    .select('-notes')
    .populate([{ path: 'owner', select: 'name' }, { path: 'createdBy', select: 'name' }])
    .limit(500).lean();

  const stats = await statsByClient(list.map((c) => c._id));
  const rows = list.map((c) => ({ ...c, stats: stats[String(c._id)] || { requirements: { total: 0, open: 0, fulfilled: 0, completed: 0 }, tasks: { total: 0, active: 0, completed: 0 } } }));
  // Hot first, then whoever has the most requirements
  rows.sort((a, b) => (CLIENT_TAG_RANK[a.tag] - CLIENT_TAG_RANK[b.tag])
    || (b.stats.requirements.total - a.stats.requirements.total)
    || a.name.localeCompare(b.name));
  res.json(rows);
});

/* ---------- one client, with its requirements ---------- */
router.get('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Client not found.');
  const c = await Client.findById(req.params.id)
    .populate([{ path: 'owner', select: 'name' }, { path: 'createdBy', select: 'name' }, { path: 'notes.user', select: 'name' }])
    .lean();
  if (!c) return fail(res, 404, 'Client not found.');

  const requirements = await Requirement.find({ client: c._id })
    .select('code title type usageType status performance usage department deadline priority raisedBy createdAt fulfilledAt')
    .populate('raisedBy', 'name').sort({ createdAt: -1 }).limit(200).lean();

  const meetings = await Meeting.find({ client: c._id })
    .select('code title scheduledAt durationMins mode status outcome organizer participants followUp')
    .populate([{ path: 'organizer', select: 'name' }, { path: 'participants', select: 'name' }])
    .sort({ scheduledAt: -1 }).limit(50).lean();

  const stats = await statsByClient([c._id]);
  res.json({ ...c, requirements, meetings, stats: stats[String(c._id)] || null });
});

/* ---------- create a lead ---------- */
router.post('/', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can add clients.');
  const name = req.body.name?.trim();
  if (!name) return fail(res, 400, 'Give the client a name.');
  const tag = CLIENT_TAGS[req.body.tag] ? req.body.tag : 'warm';
  if (await Client.findOne({ name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })) {
    return fail(res, 400, 'A client with that name already exists.');
  }

  const c = await Client.create({
    code: `CLT-${String(await nextSeq('client')).padStart(4, '0')}`,
    name,
    contact: req.body.contact?.trim(),
    phone: req.body.phone?.trim(),
    email: req.body.email?.trim(),
    industry: req.body.industry?.trim(),
    source: req.body.source?.trim(),
    tag, tagAt: new Date(), tagBy: req.user._id,
    owner: req.body.owner && mongoose.isValidObjectId(req.body.owner) ? req.body.owner : req.user._id,
    createdBy: req.user._id,
  });
  c.log(req.user, `Added as a ${CLIENT_TAGS[tag].label.toLowerCase()} lead`);
  res.status(201).json(c);
});

/* ---------- edit, including re-tagging ---------- */
router.patch('/:id', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can edit clients.');
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Client not found.');
  const c = await Client.findById(req.params.id);
  if (!c) return fail(res, 404, 'Client not found.');

  const changes = [];
  ['name', 'contact', 'phone', 'email', 'industry', 'source'].forEach((k) => {
    if (req.body[k] !== undefined && req.body[k] !== c[k]) { c[k] = req.body[k]?.trim?.() ?? req.body[k]; changes.push(k); }
  });
  if (req.body.tag && CLIENT_TAGS[req.body.tag] && req.body.tag !== c.tag) {
    changes.push(`tag ${c.tag} → ${req.body.tag}`);
    c.tag = req.body.tag; c.tagAt = new Date(); c.tagBy = req.user._id;
  }
  if (req.body.owner !== undefined) {
    c.owner = req.body.owner && mongoose.isValidObjectId(req.body.owner) ? req.body.owner : null;
    changes.push('owner');
  }
  if (req.body.active !== undefined && Boolean(req.body.active) !== c.active) {
    c.active = Boolean(req.body.active);
    changes.push(c.active ? 'reactivated' : 'archived');
  }
  if (changes.length) { c.log(req.user, `Updated ${changes.join(', ')}`); await c.save(); }
  res.json(c);
});

/* ---------- follow-up note ---------- */
router.post('/:id/notes', async (req, res) => {
  if (!canManage(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can add notes.');
  const text = req.body.text?.trim();
  if (!text) return fail(res, 400, 'Write a note first.');
  const c = await Client.findById(req.params.id);
  if (!c) return fail(res, 404, 'Client not found.');
  c.notes.push({ user: req.user._id, text });
  await c.save();
  res.json({ message: 'Added.' });
});

export default router;