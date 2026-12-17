import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { Profile } from '../types';
import { GUARD_JOBS, ROLE_JOBS, STAFF_PAGES } from './navigation';
import { cx, PageHeader } from './ui';

/** Drawn from the same list that opens the pages, so what it shows is what people really get. */
const Access: React.FC<{ profiles: Profile[]; superAdmin: boolean }> = ({ profiles, superAdmin }) => {
  const roles = ROLE_JOBS.filter(r => superAdmin || !['super_admin', 'system_hr'].includes(r.role));
  const pages = STAFF_PAGES.filter(p => roles.some(r => p.roles.includes(r.role)));
  const [role, setRole] = useState<string>(roles[0].role);
  const count = (r: string) => profiles.filter(p => p.role === r && p.is_active !== false).length;
  const chosen = roles.find(r => r.role === role)!;
  return <div className="space-y-5">
    <PageHeader title="Roles" description="What each job in AMINI can open and do. Change someone's role on the Personnel page." />
    <div className="lg:hidden space-y-4">
      <label className="block"><span className="field-label">Role</span><select className="field" value={role} onChange={e => setRole(e.target.value)}>{roles.map(r => <option key={r.role} value={r.role}>{r.name}</option>)}</select></label>
      <section className="panel p-4"><h2 className="text-xl">{chosen.name}</h2><p className="text-slate-600">{count(role)} active {count(role) === 1 ? 'account' : 'accounts'}</p><ul className="mt-2 list-disc pl-5 space-y-1">{chosen.does.map(d => <li key={d}>{d}</li>)}</ul><h3 className="mt-4 text-lg">Pages</h3><p>{pages.filter(p => p.roles.includes(chosen.role)).map(p => p.label).join(', ')}</p></section>
    </div>
    <div className="hidden lg:block space-y-5">
      <div className="panel overflow-x-auto"><table className="w-full text-[15px]">
        <thead><tr className="border-b border-slate-300 align-bottom"><th scope="col" className="text-left px-4 py-3 font-semibold">Page</th>{roles.map(r => <th key={r.role} scope="col" className="px-2 py-3 font-semibold text-sm">{r.name}<span className="block font-normal text-slate-600">{count(r.role)}</span></th>)}</tr></thead>
        <tbody>{pages.map((p, i) => <React.Fragment key={p.tab}>{p.group !== pages[i - 1]?.group && p.group && <tr><th scope="colgroup" colSpan={roles.length + 1} className="text-left px-4 pt-4 pb-1 text-slate-600 font-medium">{p.group}</th></tr>}<tr className="border-b border-slate-200"><th scope="row" className="text-left px-4 py-2 font-medium">{p.label}</th>{roles.map(r => { const on = p.roles.includes(r.role); return <td key={r.role} className={cx('text-center px-2 py-2', on && 'bg-blue-50')}>{on ? <Check className="w-4 h-4 mx-auto text-primary-dark" role="img" aria-label="Yes" /> : <span className="sr-only">No</span>}</td>; })}</tr></React.Fragment>)}</tbody></table></div>
      <div className="grid xl:grid-cols-2 gap-x-8 gap-y-4 panel p-5">{roles.map(r => <section key={r.role}><h2 className="text-lg">{r.name}</h2><ul className="list-disc pl-5">{r.does.map(d => <li key={d}>{d}</li>)}</ul></section>)}</div>
    </div>
    <section className="panel p-4 sm:p-5"><h2 className="text-lg">Guards and applicants</h2><ul className="list-disc pl-5">{GUARD_JOBS.map(d => <li key={d}>{d}</li>)}</ul></section>
  </div>;
};
export default Access;
