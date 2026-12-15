import React, { useState } from 'react';
import Logo from './Logo';
import { api } from '../services/api';

const FIELDS = [
  ['full_name', 'Full name', 'text', 'name'], ['phone', 'Phone number', 'tel', 'tel'], ['email', 'Email, for signing in', 'email', 'username'], ['password', 'Password, at least 8 characters', 'password', 'new-password'],
] as const;
type Key = (typeof FIELDS)[number][0];
const check = (k: Key, v: string) => {
  const s = v.trim();
  if (!s) return 'Fill this in.';
  if (k === 'full_name' && !/\s/.test(s)) return 'Enter your first and last name.';
  if (k === 'phone' && !/^(\+?255|0)[67]\d{8}$/.test(s.replace(/[\s-]/g, ''))) return 'Enter a Tanzanian mobile number, such as 0755 123 456.';
  if (k === 'email' && !/^\S+@\S+\.\S+$/.test(s)) return 'Enter a valid email.';
  if (k === 'password' && v.length < 8) return 'Use at least 8 characters.';
  return '';
};

const PublicApplication: React.FC<{ onBack: () => void; onSession: (s: any) => void }> = ({ onBack, onSession }) => {
  const [v, setV] = useState<Record<Key, string>>({ full_name: '', phone: '', email: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = Object.fromEntries(FIELDS.map(([k]) => [k, check(k, v[k])]).filter(([, m]) => m));
    setErrors(found);
    if (Object.keys(found).length || busy) return;
    setBusy(true); setFailed('');
    const r = await api.post<any>('/public/signup', { ...v, email: v.email.trim().toLowerCase(), phone: v.phone.replace(/[\s-]/g, '') });
    if (r.data?.token) return onSession(r.data);
    setBusy(false); setFailed(r.error || 'The account was not created. Try again.');
  };
  return (
    <div className="h-dvh overflow-y-auto bg-background">
      <header className="ocean px-6 py-5 flex items-center gap-3"><Logo className="h-10 w-auto" /><span className="font-display font-semibold text-2xl">AMINI</span></header>
      <main className="max-w-lg mx-auto px-4 py-8">
        <div className="panel p-5 sm:p-7">
          <h1 className="text-[1.75rem]">Create a guard account</h1>
          <p className="text-slate-600 mt-1">Next you fill in your details and upload your documents. You can stop and continue later.</p>
          {failed && <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">{failed}</p>}
          <form noValidate onSubmit={submit} className="mt-5 space-y-4">
            {FIELDS.map(([k, label, type, auto]) => <label key={k} className="block"><span className="field-label">{label}</span>
              <input type={type} autoComplete={auto} className="field min-h-11!" aria-invalid={!!errors[k]} value={v[k]} onChange={e => { setV({ ...v, [k]: e.target.value }); if (errors[k]) setErrors({ ...errors, [k]: check(k, e.target.value) }); }} onBlur={() => v[k] && setErrors({ ...errors, [k]: check(k, v[k]) })} />
              {errors[k] && <span className="block mt-1 text-[15px] text-red-700">{errors[k]}</span>}</label>)}
            <button type="submit" disabled={busy} className="btn btn-primary w-full min-h-11!">{busy ? 'Creating your account' : 'Create account'}</button>
            <button type="button" onClick={onBack} className="btn btn-ghost w-full">Back to sign in</button>
          </form>
        </div>
      </main>
    </div>
  );
};
export default PublicApplication;
