import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, CalendarClock, Users as UsersIcon, MapPin, Video, Phone, FileText, Repeat, X } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Avatar, Empty, Loader, Modal } from '../components/ui.jsx';
import { isManager, fmtMoment } from '../utils.js';

/*
 * Client meetings, run by Business Development.
 *
 * A meeting carries its agenda and the teammates attending; afterwards the
 * organiser writes the minutes, which closes it. From a finished meeting you
 * can schedule the follow-up in one step — it inherits the client, the people
 * and the mode, so only the date is new.
 */

const MODE_ICON = { in_person: MapPin, call: Phone, online: Video };

/* Leads and clients in one picker, kept apart so you always know which you are booking. */
function ClientOptions({ clients }) {
  const leads = clients.filter((c) => c.stage === 'lead');
  const live = clients.filter((c) => c.stage === 'client');
  return (
    <>
      {leads.length > 0 && (
        <optgroup label="Leads">
          {leads.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </optgroup>
      )}
      {live.length > 0 && (
        <optgroup label="Clients">
          {live.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </optgroup>
      )}
    </>
  );
}

/** Native datetime-local wants `YYYY-MM-DDTHH:mm` in local time. */
const toLocalInput = (d) => {
  const x = d ? new Date(d) : new Date();
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
};
const defaultSlot = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(11, 0, 0, 0);
  return toLocalInput(d);
};

function PeoplePicker({ all, value, onChange, meta }) {
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="pick-list">
      {all.length === 0 && <span className="small muted">No teammates to add yet.</span>}
      {all.map((u) => (
        <label key={u._id} className={`pick ${value.includes(u._id) ? 'on' : ''}`}>
          <input type="checkbox" checked={value.includes(u._id)} onChange={() => toggle(u._id)} />
          <Avatar name={u.name} department={u.department} size="sm" />
          <span style={{ minWidth: 0 }}>
            <b style={{ fontWeight: 600, display: 'block' }}>{u.name}</b>
            <span className="tiny muted">{meta?.DEPARTMENTS?.[u.department]?.label || meta?.ROLES?.[u.role] || u.role}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function ScheduleModal({ meeting, followUpOf, clients, people, meta, onClose, onSaved }) {
  const toast = useToast();
  const base = followUpOf || meeting;
  const [f, setF] = useState({
    client: base?.client?._id || base?.client || '',
    title: meeting?.title || (followUpOf ? `Follow-up: ${followUpOf.title}` : ''),
    agenda: meeting?.agenda || followUpOf?.nextSteps || '',
    scheduledAt: meeting?.scheduledAt ? toLocalInput(meeting.scheduledAt) : defaultSlot(),
    durationMins: meeting?.durationMins || base?.durationMins || 30,
    mode: meeting?.mode || base?.mode || 'in_person',
    location: meeting?.location || base?.location || '',
    clientAttendees: meeting?.clientAttendees || base?.clientAttendees || '',
    participants: (meeting?.participants || base?.participants || []).map((p) => p._id || p),
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (!f.client) return toast('Pick a client.', 'err');
    if (!f.title.trim()) return toast('Give the meeting a title.', 'err');
    setBusy(true);
    try {
      const body = { ...f, scheduledAt: new Date(f.scheduledAt).toISOString() };
      if (followUpOf) await api(`/meetings/${followUpOf._id}/follow-up`, { method: 'POST', body });
      else if (meeting) await api(`/meetings/${meeting._id}`, { method: 'PATCH', body });
      else await api('/meetings', { method: 'POST', body });
      toast(followUpOf ? 'Follow-up scheduled.' : meeting ? 'Meeting updated.' : 'Meeting scheduled.');
      onSaved(); onClose();
    } catch (ex) { toast(ex.message, 'err'); }
    setBusy(false);
  };

  const title = followUpOf ? `Follow-up to ${followUpOf.code}` : meeting ? `Edit ${meeting.code}` : 'Schedule a meeting';

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save} className="stack" style={{ gap: 14 }}>
        <label className="field"><span>Client</span>
          <select className="select" value={f.client} onChange={set('client')} disabled={Boolean(followUpOf)} required>
                       <option value="">Pick a lead or client…</option>
            <ClientOptions clients={clients} />
          </select>
        </label>

        <label className="field"><span>Meeting title</span>
          <input className="input" value={f.title} onChange={set('title')} placeholder="Intro call, brand review…" required />
        </label>

        <div className="form-grid">
          <label className="field"><span>Date and time</span>
            <input className="input" type="datetime-local" value={f.scheduledAt} onChange={set('scheduledAt')} required />
          </label>
          <label className="field"><span>Duration (minutes)</span>
            <input className="input" type="number" min="5" max="600" step="5" value={f.durationMins} onChange={set('durationMins')} />
          </label>
          <label className="field"><span>How</span>
            <select className="select" value={f.mode} onChange={set('mode')}>
              {Object.entries(meta.MEETING_MODES || {}).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          <label className="field"><span>{f.mode === 'online' ? 'Meeting link' : 'Where'}</span>
            <input className="input" value={f.location} onChange={set('location')}
              placeholder={f.mode === 'online' ? 'https://meet.google.com/…' : 'Their office, our studio…'} />
          </label>
        </div>

        <label className="field"><span>Agenda <span className="muted">(what the meeting is for)</span></span>
          <textarea className="textarea" rows={3} value={f.agenda} onChange={set('agenda')} />
        </label>

        <label className="field"><span>Who is coming from the client <span className="muted">(optional)</span></span>
          <input className="input" value={f.clientAttendees} onChange={set('clientAttendees')} placeholder="Names from their side" />
        </label>

        <div className="field">
          <span>Our team <span className="muted">({f.participants.length} selected)</span></span>
          <PeoplePicker all={people} value={f.participants} onChange={(v) => setF({ ...f, participants: v })} meta={meta} />
          <small>Everyone picked gets a notification and sees it on their dashboard.</small>
        </div>

        <button className="btn block" disabled={busy}>
          {busy ? 'Saving…' : followUpOf ? 'Schedule follow-up' : meeting ? 'Save changes' : 'Schedule meeting'}
        </button>
      </form>
    </Modal>
  );
}

function MinutesModal({ meeting, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    minutes: meeting.minutes || '', outcome: meeting.outcome || '', nextSteps: meeting.nextSteps || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (!f.minutes.trim()) return toast('Write what was discussed.', 'err');
    setBusy(true);
    try {
      await api(`/meetings/${meeting._id}/minutes`, { method: 'POST', body: f });
      toast('Minutes saved.');
      onSaved(); onClose();
    } catch (ex) { toast(ex.message, 'err'); }
    setBusy(false);
  };

  return (
    <Modal title={`Minutes · ${meeting.code}`} onClose={onClose}>
      <form onSubmit={save} className="stack" style={{ gap: 14 }}>
        <p className="small muted">
          {meeting.title} · {meeting.client?.name} · {fmtMoment(meeting.scheduledAt)}
        </p>
        <label className="field"><span>What was discussed</span>
          <textarea className="textarea" rows={7} value={f.minutes} onChange={set('minutes')} required autoFocus
            placeholder="The notes from the meeting…" />
        </label>
        <label className="field"><span>Outcome <span className="muted">(one line)</span></span>
          <input className="input" value={f.outcome} onChange={set('outcome')} placeholder="Agreed to send a proposal by Friday" />
        </label>
        <label className="field"><span>Next steps <span className="muted">(optional)</span></span>
          <textarea className="textarea" rows={3} value={f.nextSteps} onChange={set('nextSteps')} />
        </label>
        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : 'Save minutes'}</button>
      </form>
    </Modal>
  );
}

function MeetingCard({ m, meta, me, canOrganise, onMinutes, onFollowUp, onEdit, onCancel }) {
  const Icon = MODE_ICON[m.mode] || CalendarClock;
  const mine = String(m.organizer?._id) === String(me._id);
  const past = new Date(m.scheduledAt) < new Date();
  const people = m.participants || [];

  return (
    <article className={`panel meet-card s-${m.status}`}>
      <div className="meet-head">
        <span className={`meet-when ${past && m.status === 'scheduled' ? 'overdue' : ''}`}>
          <b>{new Date(m.scheduledAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</b>
          <span>{new Date(m.scheduledAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span>
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row" style={{ gap: 8 }}>
            <h3 style={{ minWidth: 0 }}>{m.title}</h3>
            <span className={`pill meet-${m.status}`}>{meta.MEETING_STATUS?.[m.status] || m.status}</span>
            {m.followUpOf && <span className="pill f-grey"><Repeat size={12} /> Follow-up</span>}
          </div>
          <p className="small muted" style={{ marginTop: 2 }}>
            {m.client?.name}
            {m.client?.stage === 'lead'
              ? m.client?.tag && <span className={`pill lead-${m.client.tag}`} style={{ marginLeft: 8 }}>{meta.CLIENT_TAGS?.[m.client.tag]?.label} lead</span>
              : <span className="pill stage-client" style={{ marginLeft: 8 }}>Client</span>}
          </p>
        </div>
      </div>

      <div className="meet-meta">
        <span><Icon size={14} /> {meta.MEETING_MODES?.[m.mode]?.label || m.mode}{m.location ? ` · ${m.location}` : ''}</span>
        <span><CalendarClock size={14} /> {m.durationMins} min</span>
        <span><UsersIcon size={14} /> {m.organizer?.name}{people.length ? ` +${people.length}` : ''}</span>
      </div>

      {m.agenda && <p className="small" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{m.agenda}</p>}

      {people.length > 0 && (
        <div className="row" style={{ gap: 6, marginTop: 10 }}>
          {people.map((p) => (
            <span key={p._id} className="row" style={{ gap: 5, flexWrap: 'nowrap' }} title={p.department || ''}>
              <Avatar name={p.name} department={p.department} size="sm" />
              <span className="tiny">{p.name}</span>
            </span>
          ))}
        </div>
      )}

      {m.status === 'completed' && m.minutes && (
        <div className="meet-minutes">
          <b className="tiny">Minutes</b>
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{m.minutes}</p>
          {m.outcome && <p className="small" style={{ marginTop: 6 }}><b>Outcome:</b> {m.outcome}</p>}
          {m.nextSteps && <p className="small" style={{ marginTop: 4 }}><b>Next:</b> {m.nextSteps}</p>}
        </div>
      )}

      {m.status === 'cancelled' && m.cancelReason && (
        <p className="small late-text" style={{ marginTop: 8 }}>Cancelled: {m.cancelReason}</p>
      )}

      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        {m.status !== 'cancelled' && (
          <button className="btn sm ghost" onClick={() => onMinutes(m)}>
            <FileText size={15} /> {m.status === 'completed' ? 'Edit minutes' : 'Write minutes'}
          </button>
        )}
        {canOrganise && m.status === 'completed' && !m.followUp && (
          <button className="btn sm" onClick={() => onFollowUp(m)}><Repeat size={15} /> Schedule follow-up</button>
        )}
        {m.followUp && <span className="tiny muted">Follow-up: {m.followUp.code} · {fmtMoment(m.followUp.scheduledAt)}</span>}
        {(mine || canOrganise) && m.status === 'scheduled' && (
          <>
            <button className="btn sm ghost" onClick={() => onEdit(m)}>Edit</button>
            <button className="btn sm danger" onClick={() => onCancel(m)}><X size={15} /> Cancel</button>
          </>
        )}
      </div>
    </article>
  );
}

export default function Meetings() {
  const { user, meta } = useAuth();
  const toast = useToast();
  const canOrganise = isManager(user) || user.department === 'business';
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [clients, setClients] = useState([]);
  const [people, setPeople] = useState([]);
  const [scope, setScope] = useState('upcoming');
  const [client, setClient] = useState(params.get('client') || '');
  const [modal, setModal] = useState(null);   // {kind:'new'|'edit'|'follow'|'minutes', meeting}

  const load = useCallback(() => {
    const p = new URLSearchParams({ scope });
    if (client) p.set('client', client);
    setRows(null);
    api(`/meetings?${p}`).then(setRows).catch((e) => setErr(e.message));
  }, [scope, client]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
     api('/clients?stage=all').then(setClients).catch(() => {});
    api('/users?active=true').then((u) => setPeople(u.filter((x) => x.role !== 'vendor'))).catch(() => {});
  }, []);

  const cancel = async (m) => {
    const reason = window.prompt(`Cancel "${m.title}"?\n\nReason (optional):`);
    if (reason === null) return;
    try { await api(`/meetings/${m._id}/cancel`, { method: 'POST', body: { reason } }); toast('Meeting cancelled.'); load(); }
    catch (ex) { toast(ex.message, 'err'); }
  };

  const needMinutes = useMemo(
    () => (rows || []).filter((m) => m.status === 'scheduled' && new Date(m.scheduledAt) < new Date()).length,
    [rows]
  );

  if (err) return <div className="error-box">{err}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Meetings</h1>
          <p className="muted">Client meetings, who is attending, and the minutes afterwards.</p>
        </div>
        {canOrganise && <button className="btn" onClick={() => setModal({ kind: 'new' })}><Plus size={16} /> Schedule meeting</button>}
      </div>

      <div className="toolbar">
        <div className="seg">
          {['upcoming', 'past', 'mine', 'all'].map((s) => (
            <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}>
              {s === 'mine' ? 'Mine' : s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        <select className="select" value={client} onChange={(e) => { setClient(e.target.value); setParams(e.target.value ? { client: e.target.value } : {}); }} aria-label="Client">
                  <option value="">Everyone</option>
          <ClientOptions clients={clients} />
        </select>
      </div>

      {needMinutes > 0 && scope !== 'past' && (
        <div className="notice orange" style={{ marginBottom: 14 }}>
          {needMinutes} meeting{needMinutes === 1 ? '' : 's'} already happened without minutes. Write them up while it is fresh.
        </div>
      )}

      {!rows ? <Loader /> : rows.length === 0 ? (
        <Empty title="No meetings here">
          {canOrganise ? 'Schedule one to get started.' : 'You have no meetings in this view.'}
        </Empty>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {rows.map((m) => (
            <MeetingCard
              key={m._id} m={m} meta={meta} me={user} canOrganise={canOrganise}
              onMinutes={(x) => setModal({ kind: 'minutes', meeting: x })}
              onFollowUp={(x) => setModal({ kind: 'follow', meeting: x })}
              onEdit={(x) => setModal({ kind: 'edit', meeting: x })}
              onCancel={cancel}
            />
          ))}
        </div>
      )}

      {modal?.kind === 'minutes' && (
        <MinutesModal meeting={modal.meeting} onClose={() => setModal(null)} onSaved={load} />
      )}
      {['new', 'edit', 'follow'].includes(modal?.kind) && (
        <ScheduleModal
          meeting={modal.kind === 'edit' ? modal.meeting : null}
          followUpOf={modal.kind === 'follow' ? modal.meeting : null}
          clients={clients} people={people} meta={meta}
          onClose={() => setModal(null)} onSaved={load}
        />
      )}
    </>
  );
}