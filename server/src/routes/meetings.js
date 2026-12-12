import { Router } from 'express';
import mongoose from 'mongoose';
import { resolvePeriod, inPeriod } from '../utils/period.js';
import Meeting from '../models/Meeting.js';
import Client from '../models/Client.js';
import User from '../models/User.js';
import { nextSeq } from '../models/Counter.js';
import { protect, noVendor, isManager } from '../middleware/auth.js';
import { notify } from '../services/notify.js';
import { MEETING_MODES, MEETING_STATUS } from '../utils/config.js';

const router = Router();
router.use(protect, noVendor);

const fail = (res, code, message) => res.status(code).json({ message });
const valid = (id) => id && mongoose.isValidObjectId(id);
// Business Development runs the meetings; coordinators and admins can too
const canOrganise = (u) => isManager(u) || u.department === 'business';
const idOf = (x) => String(x?._id || x || '');

const POP = [
    { path: 'client', select: 'name code tag stage contact phone email' },
  { path: 'organizer', select: 'name department' },
  { path: 'participants', select: 'name department role' },
  { path: 'completedBy', select: 'name' },
  { path: 'followUp', select: 'code title scheduledAt status' },
  { path: 'followUpOf', select: 'code title scheduledAt status' },
];

const when = (d) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const link = (m) => `/meetings?open=${m._id}`;

/* Everyone who should hear about a change: the people in the room, minus whoever acted. */
const audience = (m, actorId) =>
  [m.organizer, ...(m.participants || [])].map(idOf).filter((x) => x && x !== String(actorId));

/** Only the organiser, a participant, or a manager may see or change a meeting. */
const canSee = (m, u) =>
  isManager(u) || idOf(m.organizer) === String(u._id) || (m.participants || []).map(idOf).includes(String(u._id));

async function loadParticipants(ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const clean = ids.filter(valid);
  if (!clean.length) return [];
  // Staff and managers only — never a vendor
  const users = await User.find({ _id: { $in: clean }, active: true, role: { $ne: 'vendor' } }).select('_id name').lean();
  return users.map((u) => u._id);
}

/* ---------- list ----------
 * scope=upcoming (default) · past · mine · all   */
router.get('/', async (req, res) => {
  const { client, scope = 'upcoming', status, days } = req.query;
  const f = {};
  if (client && valid(client)) f.client = client;
  if (status && MEETING_STATUS[status]) f.status = status;

  // Staff who are not managers only ever see meetings they are part of
  if (!isManager(req.user) && req.user.department !== 'business') {
    f.$or = [{ organizer: req.user._id }, { participants: req.user._id }];
  } else if (scope === 'mine') {
    f.$or = [{ organizer: req.user._id }, { participants: req.user._id }];
  }

  const now = new Date();
  if (scope === 'upcoming') { f.scheduledAt = { $gte: new Date(+now - 2 * 3600000) }; f.status = f.status || 'scheduled'; }
  else if (scope === 'past') f.scheduledAt = { $lt: now };
  if (Number(days) > 0) f.scheduledAt = { ...(f.scheduledAt || {}), $lte: new Date(+now + Number(days) * 86400000) };
  // An explicit date range overrides the scope window entirely
  const period = resolvePeriod(req.query, 'all');
  if (period.from) f.scheduledAt = { $gte: period.from, $lte: period.to };

  const list = await Meeting.find(f).populate(POP)
    .sort({ scheduledAt: scope === 'past' ? -1 : 1 })
    .limit(300).lean();
  res.json(list);
});

router.get('/:id', async (req, res) => {
  if (!valid(req.params.id)) return fail(res, 404, 'Meeting not found.');
  const m = await Meeting.findById(req.params.id).populate(POP).lean();
  if (!m) return fail(res, 404, 'Meeting not found.');
  if (!canSee(m, req.user)) return fail(res, 403, 'You are not part of this meeting.');
  res.json(m);
});

/* ---------- schedule ---------- */
router.post('/', async (req, res) => {
  if (!canOrganise(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can schedule meetings.');
  const { client, title, agenda, scheduledAt, durationMins, mode, location, participants, clientAttendees, followUpOf } = req.body;

  if (!valid(client)) return fail(res, 400, 'Pick a client.');
  const cl = await Client.findById(client).select('name');
  if (!cl) return fail(res, 404, 'Client not found.');
  if (!title?.trim()) return fail(res, 400, 'Give the meeting a title.');
  if (!scheduledAt || Number.isNaN(Date.parse(scheduledAt))) return fail(res, 400, 'Pick a date and time.');

  const people = await loadParticipants(participants);
  const m = await Meeting.create({
    code: `MTG-${String(await nextSeq('meeting')).padStart(4, '0')}`,
    client: cl._id,
    title: title.trim(),
    agenda: agenda?.trim(),
    scheduledAt: new Date(scheduledAt),
    durationMins: Number(durationMins) > 0 ? Number(durationMins) : 30,
    mode: MEETING_MODES[mode] ? mode : 'in_person',
    location: location?.trim(),
    clientAttendees: clientAttendees?.trim(),
    organizer: req.user._id,
    participants: people,
    followUpOf: valid(followUpOf) ? followUpOf : null,
    createdBy: req.user._id,
  });

  // Link it back to the meeting it follows, so the chain reads both ways
  if (m.followUpOf) await Meeting.findByIdAndUpdate(m.followUpOf, { followUp: m._id });

  m.log(req.user, `Scheduled with ${cl.name} for ${when(m.scheduledAt)}`);
  notify(people, {
    type: 'meeting', title: `Meeting: ${m.title}`,
    message: `${req.user.name} added you to a meeting with ${cl.name} on ${when(m.scheduledAt)}.`,
    link: link(m), actor: req.user,
  });
  res.status(201).json(await Meeting.findById(m._id).populate(POP).lean());
});

/* ---------- edit (reschedule, change the room) ---------- */
router.patch('/:id', async (req, res) => {
  if (!valid(req.params.id)) return fail(res, 404, 'Meeting not found.');
  const m = await Meeting.findById(req.params.id);
  if (!m) return fail(res, 404, 'Meeting not found.');
  if (!isManager(req.user) && idOf(m.organizer) !== String(req.user._id)) {
    return fail(res, 403, 'Only the organiser can change this meeting.');
  }
  if (m.status === 'cancelled') return fail(res, 400, 'This meeting was cancelled.');

  const changes = [];
  let moved = false;
  if (req.body.title?.trim() && req.body.title.trim() !== m.title) { m.title = req.body.title.trim(); changes.push('title'); }
  if (req.body.agenda !== undefined) { m.agenda = req.body.agenda?.trim(); changes.push('agenda'); }
  if (req.body.location !== undefined) { m.location = req.body.location?.trim(); changes.push('location'); }
  if (req.body.clientAttendees !== undefined) { m.clientAttendees = req.body.clientAttendees?.trim(); changes.push('client attendees'); }
  if (req.body.mode && MEETING_MODES[req.body.mode] && req.body.mode !== m.mode) { m.mode = req.body.mode; changes.push('mode'); }
  if (Number(req.body.durationMins) > 0 && Number(req.body.durationMins) !== m.durationMins) {
    m.durationMins = Number(req.body.durationMins); changes.push('duration');
  }
  if (req.body.scheduledAt && !Number.isNaN(Date.parse(req.body.scheduledAt))
      && +new Date(req.body.scheduledAt) !== +m.scheduledAt) {
    m.scheduledAt = new Date(req.body.scheduledAt); changes.push(`moved to ${when(m.scheduledAt)}`); moved = true;
  }
  if (req.body.participants !== undefined) {
    const before = (m.participants || []).map(idOf);
    m.participants = await loadParticipants(req.body.participants);
    const after = m.participants.map(idOf);
    const added = after.filter((x) => !before.includes(x));
    if (added.length || before.length !== after.length) changes.push('participants');
    if (added.length) {
      notify(added, {
        type: 'meeting', title: `Meeting: ${m.title}`,
        message: `${req.user.name} added you to a meeting on ${when(m.scheduledAt)}.`,
        link: link(m), actor: req.user,
      });
    }
  }
  if (!changes.length) return res.json(await Meeting.findById(m._id).populate(POP).lean());

  m.log(req.user, `Updated ${changes.join(', ')}`);
  await m.save();
  if (moved) {
    notify(audience(m, req.user._id), {
      type: 'meeting', title: `${m.code} moved`,
      message: `"${m.title}" is now ${when(m.scheduledAt)}.`, link: link(m), actor: req.user,
    });
  }
  res.json(await Meeting.findById(m._id).populate(POP).lean());
});

/* ---------- minutes: what was discussed ----------
 * Writing minutes marks the meeting completed. The organiser or any
 * participant can write them, so whoever took notes can file them. */
router.post('/:id/minutes', async (req, res) => {
  if (!valid(req.params.id)) return fail(res, 404, 'Meeting not found.');
  const m = await Meeting.findById(req.params.id);
  if (!m) return fail(res, 404, 'Meeting not found.');
  if (!canSee(m, req.user)) return fail(res, 403, 'You are not part of this meeting.');
  if (m.status === 'cancelled') return fail(res, 400, 'This meeting was cancelled.');

  const minutes = req.body.minutes?.trim();
  if (!minutes) return fail(res, 400, 'Write what was discussed.');

  const first = m.status !== 'completed';
  m.minutes = minutes;
  m.outcome = req.body.outcome?.trim() || m.outcome;
  m.nextSteps = req.body.nextSteps?.trim() || m.nextSteps;
  m.status = 'completed';
  m.completedAt = m.completedAt || new Date();
  m.completedBy = req.user._id;
  m.log(req.user, first ? 'Minutes recorded · meeting completed' : 'Minutes updated');
  await m.save();

  if (first) {
    notify(audience(m, req.user._id), {
      type: 'meeting', title: `Minutes for ${m.code}`,
      message: `${req.user.name} wrote up "${m.title}".${m.outcome ? ` Outcome: ${m.outcome.slice(0, 120)}` : ''}`,
      link: link(m), actor: req.user,
    });
  }
  res.json(await Meeting.findById(m._id).populate(POP).lean());
});

/* ---------- schedule the follow-up ----------
 * Carries the client, participants and mode over by default, so a follow-up
 * is one date away rather than a form to fill in again. */
router.post('/:id/follow-up', async (req, res) => {
  if (!canOrganise(req.user)) return fail(res, 403, 'Only Business Development or a coordinator can schedule meetings.');
  if (!valid(req.params.id)) return fail(res, 404, 'Meeting not found.');
  const prev = await Meeting.findById(req.params.id);
  if (!prev) return fail(res, 404, 'Meeting not found.');
  if (prev.followUp) return fail(res, 400, 'A follow-up is already scheduled for this meeting.');

  const { scheduledAt, title, agenda, durationMins, mode, location, participants, clientAttendees } = req.body;
  if (!scheduledAt || Number.isNaN(Date.parse(scheduledAt))) return fail(res, 400, 'Pick a date and time for the follow-up.');

  const cl = await Client.findById(prev.client).select('name');
  const people = participants !== undefined ? await loadParticipants(participants) : prev.participants;

  const m = await Meeting.create({
    code: `MTG-${String(await nextSeq('meeting')).padStart(4, '0')}`,
    client: prev.client,
    title: title?.trim() || `Follow-up: ${prev.title}`,
    agenda: agenda?.trim() || prev.nextSteps || prev.agenda,
    scheduledAt: new Date(scheduledAt),
    durationMins: Number(durationMins) > 0 ? Number(durationMins) : prev.durationMins,
    mode: MEETING_MODES[mode] ? mode : prev.mode,
    location: location?.trim() ?? prev.location,
    clientAttendees: clientAttendees?.trim() ?? prev.clientAttendees,
    organizer: req.user._id,
    participants: people,
    followUpOf: prev._id,
    createdBy: req.user._id,
  });
  prev.followUp = m._id;
  prev.log(req.user, `Follow-up ${m.code} scheduled for ${when(m.scheduledAt)}`);
  await prev.save();

  m.log(req.user, `Follow-up to ${prev.code}, with ${cl?.name || 'the client'}`);
  notify(people.map(idOf), {
    type: 'meeting', title: `Follow-up: ${m.title}`,
    message: `${req.user.name} scheduled a follow-up with ${cl?.name || 'the client'} on ${when(m.scheduledAt)}.`,
    link: link(m), actor: req.user,
  });
  res.status(201).json(await Meeting.findById(m._id).populate(POP).lean());
});

/* ---------- cancel ---------- */
router.post('/:id/cancel', async (req, res) => {
  if (!valid(req.params.id)) return fail(res, 404, 'Meeting not found.');
  const m = await Meeting.findById(req.params.id);
  if (!m) return fail(res, 404, 'Meeting not found.');
  if (!isManager(req.user) && idOf(m.organizer) !== String(req.user._id)) {
    return fail(res, 403, 'Only the organiser can cancel this meeting.');
  }
  if (m.status === 'completed') return fail(res, 400, 'This meeting already has minutes.');

  m.status = 'cancelled';
  m.cancelledAt = new Date();
  m.cancelReason = req.body.reason?.trim();
  m.log(req.user, `Cancelled${m.cancelReason ? `: ${m.cancelReason}` : ''}`);
  await m.save();
  notify(audience(m, req.user._id), {
    type: 'meeting', title: `${m.code} cancelled`,
    message: `"${m.title}" on ${when(m.scheduledAt)} was cancelled${m.cancelReason ? `: ${m.cancelReason}` : ''}.`,
    link: link(m), actor: req.user,
  });
  res.json(await Meeting.findById(m._id).populate(POP).lean());
});

export default router;