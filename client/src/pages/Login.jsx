import { useEffect, useState } from 'react';
import { Inbox, UserCheck, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api.js';
import { BrandLogo, BrandLine } from '../components/Brand.jsx';

export default function Login() {
  const { login, setup } = useAuth();
  const [needsSetup, setNeedsSetup] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api('/auth/status').then((r) => setNeedsSetup(r.needsSetup)).catch(() => {}); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      if (needsSetup) await setup(form);
      else await login(form.email, form.password);
    } catch (ex) { setErr(ex.message); }
    setBusy(false);
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="auth">
      <section className="auth-art">
        <BrandLogo light />
        <div>
          {/* The brand book's own line, in the brand's own voice */}
          <h1>Built on <em>Ideas</em>, Driven by <em>Purpose</em>.</h1>
          <p style={{ color: '#c3b9d8', marginTop: 16, maxWidth: '44ch' }}>
            Every creative requirement, from the brief that raises it to the file that closes it —
            with the clock running so you always know when work started and how long it took.
          </p>
        </div>
        <div>
          <div className="auth-relay" aria-hidden="true">
            <span className="n" style={{ background: 'var(--coral)' }}><Inbox size={20} /></span>
            <span className="l" />
            <span className="n" style={{ background: 'var(--coral)' }}><UserCheck size={20} /></span>
            <span className="l" />
            <span className="n" style={{ background: 'var(--coral)' }}><CheckCircle2 size={20} /></span>
          </div>
          <div className="auth-relay-labels"><span>Raise</span><span>Assign</span><span>Deliver</span></div>
          <div style={{ marginTop: 26 }}><BrandLine /></div>
          <p className="auth-foot" style={{ marginTop: 14 }}>
            Elevage Advertising LLC · #903, Platinum Business Center, Al Nahda&nbsp;-&nbsp;2, Dubai&nbsp;-&nbsp;UAE<br />
            +971 5594 33518 · <a href="https://elevageadvertising.com" target="_blank" rel="noreferrer">elevageadvertising.com</a>
          </p>
        </div>
      </section>
      <section className="auth-form">
        <form onSubmit={submit}>
          <div>
            <h2 style={{ fontSize: '1.6rem' }}>{needsSetup ? 'Create the admin account' : 'Sign in'}</h2>
            <p className="muted small" style={{ marginTop: 6 }}>
              {needsSetup ? 'This is a fresh install. The first account gets full admin access.' : 'Use the email your admin set up for you.'}
            </p>
          </div>
          {needsSetup && (
            <label className="field"><span>Your name</span><input className="input" value={form.name} onChange={set('name')} required /></label>
          )}
          <label className="field"><span>Email</span><input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} required /></label>
          <label className="field"><span>Password</span><input className="input" type="password" autoComplete={needsSetup ? 'new-password' : 'current-password'} minLength={needsSetup ? 6 : undefined} value={form.password} onChange={set('password')} required /></label>
          {err && <div className="error-box">{err}</div>}
          <button className="btn block" disabled={busy}>{busy ? 'Please wait…' : needsSetup ? 'Create account' : 'Sign in'}</button>
        </form>
      </section>
    </div>
  );
}
