import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Building2, Pencil } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Empty, Loader, Modal } from '../components/ui.jsx';
import { isManager } from '../utils.js';

/*
 * Clients (leads) — owned by Business Development.
 *
 * Each row carries its own roll-up: how many requirements have been raised for
 * that client and how many are finished, plus the task count underneath. The
 * list is ordered hot → warm → cold, then by how much work the client brings.
 */

const TAG_ORDER = ['hot', 'warm', 'cold'];

export function ClientTag({ tag, meta }) {
  if (!tag) return null;
  const label = meta?.CLIENT_TAGS?.[tag]?.label || tag;
  return <span className={`pill lead-${tag}`}>{label}</span>;
}

function ClientForm({ client, meta, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: client?.name || '', contact: client?.contact || '', phone: client?.phone || '',
    email: client?.email || '', industry: client?.industry || '', source: client?.source || '',
    tag: client?.tag || 'warm',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) return toast('Give the client a name.', 'err');
    setBusy(true);
    try {
      if (client) await api(`/clients/${client._id}`, { method: 'PATCH', body: f });
      else await api('/clients', { method: 'POST', body: f });
      toast(client ? 'Client updated.' : 'Client added.');
      onSaved();
      onClose();
    } catch (ex) { toast(ex.message, 'err'); }
    setBusy(false);
  };

  return (
    <Modal title={client ? `Edit ${client.name}` : 'New client / lead'} onClose={onClose}>
      <form onSubmit={save} className="stack" style={{ gap: 14 }}>
        <label className="field"><span>Client / company name</span>
          <input className="input" value={f.name} onChange={set('name')} required autoFocus />
        </label>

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

        <div className="form-grid">
          <label className="field"><span>Contact person</span><input className="input" value={f.contact} onChange={set('contact')} /></label>
          <label className="field"><span>Phone</span><input className="input" value={f.phone} onChange={set('phone')} /></label>
          <label className="field"><span>Email</span><input className="input" type="email" value={f.email} onChange={set('email')} /></label>
          <label className="field"><span>Industry</span><input className="input" value={f.industry} onChange={set('industry')} /></label>
          <label className="field full"><span>Where did this lead come from?</span>
            <input className="input" value={f.source} onChange={set('source')} placeholder="Referral, walk-in, website…" />
          </label>
        </div>

        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : client ? 'Save changes' : 'Add client'}</button>
      </form>
    </Modal>
  );
}

export default function Clients() {
  const { user, meta } = useAuth();
  const canManage = isManager(user) || user.department === 'business';
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);   // client object, or 'new'

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (tag) p.set('tag', tag);
    if (q.trim()) p.set('q', q.trim());
    setRows(null);
    api(`/clients?${p}`).then(setRows).catch((e) => setErr(e.message));
  }, [tag, q]);

  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const totals = useMemo(() => {
    const list = rows || [];
    return {
      total: list.length,
      ...Object.fromEntries(TAG_ORDER.map((t) => [t, list.filter((c) => c.tag === t).length])),
      requirements: list.reduce((n, c) => n + c.stats.requirements.total, 0),
    };
  }, [rows]);

  if (err) return <div className="error-box">{err}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Clients</h1>
          <p className="muted">Leads and clients owned by Business Development, with the work raised for each.</p>
        </div>
        {canManage && <button className="btn" onClick={() => setEditing('new')}><Plus size={16} /> New client</button>}
      </div>

      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input className="input" placeholder="Search clients…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="seg">
          <button aria-pressed={!tag} onClick={() => setTag('')}>All</button>
          {TAG_ORDER.map((t) => (
            <button key={t} aria-pressed={tag === t} onClick={() => setTag(t)}>
              {meta.CLIENT_TAGS?.[t]?.label || t}
            </button>
          ))}
        </div>
      </div>

      {!rows ? <Loader /> : rows.length === 0 ? (
        <Empty title="No clients yet">
          {canManage ? 'Add your first lead to start tracking the work raised for them.' : 'Business Development has not added any clients yet.'}
        </Empty>
      ) : (
        <>
          <div className="stats">
            <div className="stat"><span className="stat-n">{totals.total}</span><span className="stat-l">Clients</span></div>
            <div className="stat lead-top-hot"><span className="stat-n">{totals.hot}</span><span className="stat-l">Hot</span></div>
            <div className="stat lead-top-warm"><span className="stat-n">{totals.warm}</span><span className="stat-l">Warm</span></div>
            <div className="stat lead-top-cold"><span className="stat-n">{totals.cold}</span><span className="stat-l">Cold</span></div>
            <div className="stat"><span className="stat-n">{totals.requirements}</span><span className="stat-l">Requirements raised</span></div>
          </div>

          <section className="panel">
            <div className="table-wrap">
              <table className="people">
                <thead>
                  <tr>
                    <th>Client</th><th>Lead</th><th>Contact</th>
                    <th>Requirements</th><th>Open</th><th>Completed</th>
                    <th>Tasks done</th>{canManage && <th />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c._id}>
                      <td>
                        <Link to={`/requirements?client=${c._id}`} className="row" style={{ gap: 8, textDecoration: 'none' }}>
                          <span className="client-ico"><Building2 size={14} /></span>
                          <span style={{ minWidth: 0 }}>
                            <b style={{ fontWeight: 600, display: 'block' }}>{c.name}</b>
                            <span className="code">{c.code}{c.industry ? ` · ${c.industry}` : ''}</span>
                          </span>
                        </Link>
                      </td>
                      <td><ClientTag tag={c.tag} meta={meta} /></td>
                      <td className="small">
                        {c.contact || <span className="muted">—</span>}
                        {c.phone && <div className="tiny muted">{c.phone}</div>}
                      </td>
                      <td className="mono"><b>{c.stats.requirements.total}</b></td>
                      <td className="mono">{c.stats.requirements.open || '–'}</td>
                      <td className="mono">{(c.stats.requirements.completed + c.stats.requirements.fulfilled) || '–'}</td>
                      <td className="mono">{c.stats.tasks.completed || '–'}</td>
                      {canManage && (
                        <td>
                          <button className="icon-btn" title="Edit client" onClick={() => setEditing(c)}><Pencil size={15} /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {editing && (
        <ClientForm
          client={editing === 'new' ? null : editing}
          meta={meta}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </>
  );
}