import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Building2, Pencil, ArrowRightCircle, XCircle, CalendarClock, RotateCcw } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Empty, Loader, Modal } from '../components/ui.jsx';
import { isManager, fmtMomentShort } from '../utils.js';

/*
 * The Business Development pipeline, in two views off one component.
 *
 *   /leads    → prospects, hottest first, with the meeting history that
 *               decides whether they are actually moving. Convert → client.
 *   /clients  → converted clients, busiest first, with the requirement and
 *               task roll-up for each.
 *
 * Both read the same endpoint with ?stage=, because a lead and a client are
 * the same record at two points in its life: converting keeps the _id, so
 * every meeting and follow-up the lead had stays attached to the client.
 */

const TAG_ORDER = ['hot', 'warm', 'cold'];

export function ClientTag({ tag, meta }) {
  if (!tag) return null;
  const label = meta?.CLIENT_TAGS?.[tag]?.label || tag;
  return <span className={`pill lead-${tag}`}>{label}</span>;
}

export function StageTag({ stage, meta }) {
  if (!stage) return null;
  return <span className={`pill stage-${stage}`}>{meta?.CLIENT_STAGES?.[stage]?.label || stage}</span>;
}

function ClientForm({ client, stage, meta, onClose, onSaved }) {
  const toast = useToast();
  const isLead = (client?.stage || stage) === 'lead';
  const [f, setF] = useState({
    name: client?.name || '', contact: client?.contact || '', phone: client?.phone || '',
    email: client?.email || '', industry: client?.industry || '', source: client?.source || '',
    tag: client?.tag || 'warm',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) return toast('Give them a name.', 'err');
    setBusy(true);
    try {
      if (client) await api(`/clients/${client._id}`, { method: 'PATCH', body: f });
      else await api('/clients', { method: 'POST', body: { ...f, stage } });
      toast(client ? 'Saved.' : isLead ? 'Lead added.' : 'Client added.');
      onSaved(); onClose();
    } catch (ex) { toast(ex.message, 'err'); }
    setBusy(false);
  };

  const title = client ? `Edit ${client.name}` : isLead ? 'New lead' : 'New client';

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save} className="stack" style={{ gap: 14 }}>
        <label className="field"><span>Company / person name</span>
          <input className="input" value={f.name} onChange={set('name')} required autoFocus />
        </label>

        {isLead && (
          <div className="field">
            <span>How warm is this lead?</span>
            <div className="chips">
              {TAG_ORDER.map((t) => (
                <button type="button" key={t} className={`chip lead-chip lead-${t}`} aria-pressed={f.tag === t}
                  onClick={() => setF({ ...f, tag: t })}>
                  {meta.CLIENT_TAGS?.[t]?.label || t}
                </button>
              ))}
            </div>
            <small>{meta.CLIENT_TAGS?.[f.tag]?.hint}</small>
          </div>
        )}

        <div className="form-grid">
          <label className="field"><span>Contact person</span><input className="input" value={f.contact} onChange={set('contact')} /></label>
          <label className="field"><span>Phone</span><input className="input" value={f.phone} onChange={set('phone')} /></label>
          <label className="field"><span>Email</span><input className="input" type="email" value={f.email} onChange={set('email')} /></label>
          <label className="field"><span>Industry</span><input className="input" value={f.industry} onChange={set('industry')} /></label>
          <label className="field full"><span>Where did this come from?</span>
            <input className="input" value={f.source} onChange={set('source')} placeholder="Referral, walk-in, website…" />
          </label>
        </div>

        {!client && !isLead && (
          <p className="tiny muted">Adding straight to the client book skips the lead stage — use this for clients you already work with.</p>
        )}

        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : client ? 'Save changes' : isLead ? 'Add lead' : 'Add client'}</button>
      </form>
    </Modal>
  );
}

/* Convert → client, or write a lead off as lost. Same shape, different verb. */
function StageModal({ target, to, meta, onClose, onSaved }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const convert = to === 'client';

  const go = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/clients/${target._id}/stage`, { method: 'POST', body: { stage: to, reason } });
      toast(convert ? `${target.name} is now a client.` : to === 'lost' ? 'Marked lost.' : 'Reopened as a lead.');
      onSaved(); onClose();
    } catch (ex) { toast(ex.message, 'err'); }
    setBusy(false);
  };

  const title = convert ? `Convert ${target.name}` : to === 'lost' ? `Mark ${target.name} lost` : `Reopen ${target.name}`;

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={go} className="stack" style={{ gap: 14 }}>
        {convert ? (
          <div className="notice">
            <b>{target.name}</b> becomes a client and gets a new CLT code — {target.code} is kept on the record as its lead number.
            <ul className="tiny" style={{ margin: '8px 0 0 18px' }}>
              <li>All {target.meetings?.total || 0} meeting{target.meetings?.total === 1 ? '' : 's'} and every note stay attached.</li>
              <li>Marketing can start linking requirements to them.</li>
              <li>They move off the Leads page and onto Clients.</li>
            </ul>
          </div>
        ) : to === 'lost' ? (
          <p className="small muted">
            Lost leads drop out of the main list but keep their meetings and notes, so you can reopen them later.
            A lead with open requirements cannot be written off.
          </p>
        ) : (
          <p className="small muted">Puts {target.name} back on the Leads page as a {meta.CLIENT_TAGS?.[target.tag]?.label?.toLowerCase() || 'warm'} lead.</p>
        )}

        <label className="field">
          <span>{convert ? 'Note for the record (optional)' : to === 'lost' ? 'Why did it not go ahead?' : 'Note (optional)'}</span>
          <textarea className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={convert ? 'Signed the retainer on 12 Dec…' : 'Went with another agency, budget cut…'} />
        </label>

        <button className={`btn block ${to === 'lost' ? 'danger' : ''}`} disabled={busy}>
          {busy ? 'Working…' : convert ? 'Convert to client' : to === 'lost' ? 'Mark as lost' : 'Reopen lead'}
        </button>
      </form>
    </Modal>
  );
}

const MeetingCell = ({ m }) => {
  if (!m || !m.total) return <span className="muted tiny">Never met</span>;
  return (
    <span className="small">
      <b>{m.total}</b>
      {m.upcoming > 0 && <span className="tiny ok-text"> · {m.upcoming} booked</span>}
    </span>
  );
};

export default function Clients({ stage = 'client' }) {
  const { user, meta } = useAuth();
  const canManage = isManager(user) || user.department === 'business';
  const leadView = stage === 'lead';

  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [tag, setTag] = useState('');
  const [showLost, setShowLost] = useState(false);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);          // record, or 'new'
  const [moving, setMoving] = useState(null);            // { target, to }

  // flip back to the default filters when the route changes between the two views
  useEffect(() => { setTag(''); setShowLost(false); setQ(''); }, [stage]);

  const load = useCallback(() => {
    const p = new URLSearchParams({ stage: leadView && showLost ? 'lost' : stage });
    if (tag) p.set('tag', tag);
    if (q.trim()) p.set('q', q.trim());
    setRows(null);
    api(`/clients?${p}`).then(setRows).catch((e) => setErr(e.message));
  }, [stage, leadView, showLost, tag, q]);

  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const totals = useMemo(() => {
    const list = rows || [];
    return {
      total: list.length,
      ...Object.fromEntries(TAG_ORDER.map((t) => [t, list.filter((c) => c.tag === t).length])),
      quiet: list.filter((c) => !c.meetings?.upcoming).length,
      met: list.filter((c) => c.meetings?.total).length,
      requirements: list.reduce((n, c) => n + c.stats.requirements.total, 0),
      completed: list.reduce((n, c) => n + c.stats.requirements.completed + c.stats.requirements.fulfilled, 0),
      tasksDone: list.reduce((n, c) => n + c.stats.tasks.completed, 0),
    };
  }, [rows]);

  if (err) return <div className="error-box">{err}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{leadView ? 'Leads' : 'Clients'}</h1>
          <p className="muted">
            {leadView
              ? 'Prospects Business Development is working on. Meet them, follow up, then convert.'
              : 'Converted clients, with the work raised for each.'}
          </p>
        </div>
        {canManage && (
          <button className="btn" onClick={() => setEditing('new')}>
            <Plus size={16} /> {leadView ? 'New lead' : 'New client'}
          </button>
        )}
      </div>

      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input className="input" placeholder={leadView ? 'Search leads…' : 'Search clients…'} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {leadView && (
          <>
            <div className="seg">
              <button aria-pressed={!tag && !showLost} onClick={() => { setTag(''); setShowLost(false); }}>All</button>
              {TAG_ORDER.map((t) => (
                <button key={t} aria-pressed={tag === t && !showLost} onClick={() => { setTag(t); setShowLost(false); }}>
                  {meta.CLIENT_TAGS?.[t]?.label || t}
                </button>
              ))}
              <button aria-pressed={showLost} onClick={() => { setShowLost(true); setTag(''); }}>Lost</button>
            </div>
          </>
        )}
      </div>

      {!rows ? <Loader /> : rows.length === 0 ? (
        <Empty title={leadView ? (showLost ? 'No lost leads' : 'No leads yet') : 'No clients yet'}>
          {!canManage ? 'Business Development has not added anyone yet.'
            : leadView ? 'Add your first lead, book a meeting, then convert them when they say yes.'
              : 'Convert a lead from the Leads page, or add a client you already work with.'}
        </Empty>
      ) : (
        <>
          <div className="stats">
            {leadView && showLost ? (
              <>
                <div className="stat"><span className="stat-n">{totals.total}</span><span className="stat-l">Written off</span></div>
                <div className="stat"><span className="stat-n">{totals.met}</span><span className="stat-l">We had met</span></div>
              </>
            ) : leadView ? (
              <>
                <div className="stat"><span className="stat-n">{totals.total}</span><span className="stat-l">Leads</span></div>
                <div className="stat lead-top-hot"><span className="stat-n">{totals.hot}</span><span className="stat-l">Hot</span></div>
                <div className="stat lead-top-warm"><span className="stat-n">{totals.warm}</span><span className="stat-l">Warm</span></div>
                <div className="stat lead-top-cold"><span className="stat-n">{totals.cold}</span><span className="stat-l">Cold</span></div>
                <div className="stat"><span className="stat-n">{totals.quiet}</span><span className="stat-l">No meeting booked</span></div>
              </>
            ) : (
              <>
                <div className="stat"><span className="stat-n">{totals.total}</span><span className="stat-l">Clients</span></div>
                <div className="stat"><span className="stat-n">{totals.requirements}</span><span className="stat-l">Requirements raised</span></div>
                <div className="stat"><span className="stat-n">{totals.completed}</span><span className="stat-l">Delivered</span></div>
                <div className="stat"><span className="stat-n">{totals.tasksDone}</span><span className="stat-l">Tasks done</span></div>
              </>
            )}
          </div>

          <section className="panel">
            <div className="table-wrap">
              <table className="people">
                <thead>
                  {leadView ? (
                    <tr>
                      <th>Lead</th><th>Temperature</th><th>Contact</th>
                      <th>Meetings</th><th>Last met</th><th>Next meeting</th>{canManage && <th />}
                    </tr>
                  ) : (
                    <tr>
                      <th>Client</th><th>Contact</th><th>Meetings</th>
                      <th>Requirements</th><th>Open</th><th>Delivered</th>
                      <th>Tasks done</th>{canManage && <th />}
                    </tr>
                  )}
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const nameCell = (
                      <td>
                        <Link to={leadView ? `/meetings?client=${c._id}` : `/requirements?client=${c._id}`} className="row" style={{ gap: 8, textDecoration: 'none' }}>
                          <span className="client-ico"><Building2 size={14} /></span>
                          <span style={{ minWidth: 0 }}>
                            <b style={{ fontWeight: 600, display: 'block' }}>{c.name}</b>
                            <span className="code">
                              {c.code}{c.leadCode ? ` · was ${c.leadCode}` : ''}{c.industry ? ` · ${c.industry}` : ''}
                            </span>
                          </span>
                        </Link>
                      </td>
                    );
                    const contactCell = (
                      <td className="small">
                        {c.contact || <span className="muted">—</span>}
                        {c.phone && <div className="tiny muted">{c.phone}</div>}
                      </td>
                    );
                    const actions = canManage && (
                      <td>
                        <span className="row" style={{ gap: 4, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                          {c.stage === 'lead' && (
                            <button className="icon-btn go" title="Convert to client" onClick={() => setMoving({ target: c, to: 'client' })}>
                              <ArrowRightCircle size={16} />
                            </button>
                          )}
                          {c.stage === 'lost' && (
                            <button className="icon-btn" title="Reopen as a lead" onClick={() => setMoving({ target: c, to: 'lead' })}>
                              <RotateCcw size={15} />
                            </button>
                          )}
                          <button className="icon-btn" title="Edit" onClick={() => setEditing(c)}><Pencil size={15} /></button>
                          {c.stage === 'lead' && (
                            <button className="icon-btn danger" title="Mark lost" onClick={() => setMoving({ target: c, to: 'lost' })}>
                              <XCircle size={15} />
                            </button>
                          )}
                        </span>
                      </td>
                    );

                    return leadView ? (
                      <tr key={c._id} className={c.stage === 'lost' ? 'dimmed' : ''}>
                        {nameCell}
                        <td>
                          <ClientTag tag={c.tag} meta={meta} />
                          {c.stage === 'lost' && <div className="tiny muted" style={{ marginTop: 4 }}>{c.lostReason || 'Lost'}</div>}
                        </td>
                        {contactCell}
                        <td><MeetingCell m={c.meetings} /></td>
                        <td className="small">{c.meetings?.lastAt ? fmtMomentShort(c.meetings.lastAt) : <span className="muted">—</span>}</td>
                        <td className="small">
                          {c.meetings?.nextAt
                            ? <span className="row" style={{ gap: 5, flexWrap: 'nowrap' }}><CalendarClock size={13} />{fmtMomentShort(c.meetings.nextAt)}</span>
                            : <Link to={`/meetings?client=${c._id}`} className="tiny warn-text plain">Nothing booked</Link>}
                        </td>
                        {actions}
                      </tr>
                    ) : (
                      <tr key={c._id}>
                        {nameCell}
                        {contactCell}
                        <td><MeetingCell m={c.meetings} /></td>
                        <td className="mono"><b>{c.stats.requirements.total}</b></td>
                        <td className="mono">{c.stats.requirements.open || '–'}</td>
                        <td className="mono">{(c.stats.requirements.completed + c.stats.requirements.fulfilled) || '–'}</td>
                        <td className="mono">{c.stats.tasks.completed || '–'}</td>
                        {actions}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {editing && (
        <ClientForm
          client={editing === 'new' ? null : editing}
          stage={stage} meta={meta}
          onClose={() => setEditing(null)} onSaved={load}
        />
      )}
      {moving && (
        <StageModal
          target={moving.target} to={moving.to} meta={meta}
          onClose={() => setMoving(null)} onSaved={load}
        />
      )}
    </>
  );
}