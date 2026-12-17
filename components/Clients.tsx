import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Printer, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { esc, printPage } from '../utils/print';
import { CompanyDetails, monthName, recentMonths } from './money';
import { Badge, ConfirmModal, EmptyState, formatDate, formatTZS, isoDay, Modal, notify, PageHeader, StatStrip, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface Client { id: string; name: string; contact_name?: string; phone?: string; email?: string; address?: string; tin?: string; vrn?: string; is_active: boolean; owed: number; overdue: number }
interface SiteRow { id: string; name: string; client_id?: string | null; rate_per_guard?: number | null; posts: number; guards: number }
interface Line { text: string; qty: number; price: number }
interface Invoice { id: string; client_id: string; client_name: string; client_address?: string; client_tin?: string; client_vrn?: string; contact_name?: string; number: string; month?: string; issue_date: string; due_date: string; lines: Line[]; vat_rate: number; subtotal: number; vat: number; total: number; paid: number; status: 'draft' | 'sent' | 'paid' | 'void'; overdue: boolean; notes?: string; payments: Array<{ id: string; amount: number; paid_on: string; method?: string; reference?: string; recorded_by?: string }> }
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const stateOf = (i: Invoice) => (i.overdue ? 'overdue' : i.status === 'sent' && i.paid > 0 ? 'part' : i.status);
const STATE: Record<string, [string, 'good' | 'warn' | 'bad' | 'info' | 'neutral']> = { draft: ['Draft', 'warn'], sent: ['Sent', 'info'], part: ['Part paid', 'info'], overdue: ['Overdue', 'bad'], paid: ['Paid', 'good'], void: ['Cancelled', 'neutral'] };

const invoiceHtml = (i: Invoice, c: CompanyDetails) => `<div class="row"><div><h1>Invoice</h1><p><b>${esc(i.number)}</b></p><p>Date: ${esc(formatDate(i.issue_date))}</p><p>Due: ${esc(formatDate(i.due_date))}</p></div>
<div class="n"><h2>${esc(c.name)}</h2>${[c.address, c.phone, c.contact_email].filter(Boolean).map(x => `<p>${esc(x)}</p>`).join('')}${c.tin ? `<p>TIN ${esc(c.tin)}</p>` : ''}${c.vrn ? `<p>VRN ${esc(c.vrn)}</p>` : ''}</div></div>
<h2>To</h2><p><b>${esc(i.client_name)}</b></p>${[i.contact_name, i.client_address].filter(Boolean).map(x => `<p>${esc(x)}</p>`).join('')}${i.client_tin ? `<p>TIN ${esc(i.client_tin)}</p>` : ''}${i.client_vrn ? `<p>VRN ${esc(i.client_vrn)}</p>` : ''}
<table><thead><tr><th>Description</th><th class="n">Quantity</th><th class="n">Price, TZS</th><th class="n">Amount, TZS</th></tr></thead><tbody>${i.lines.map(l => `<tr><td>${esc(l.text)}</td><td class="n">${n(l.qty)}</td><td class="n">${n(l.price)}</td><td class="n">${n(l.qty * l.price)}</td></tr>`).join('')}</tbody></table>
<table class="sum"><tbody>${i.vat_rate ? `<tr><td>Before VAT</td><td class="n">${n(i.subtotal)}</td></tr><tr><td>VAT ${i.vat_rate}%</td><td class="n">${n(i.vat)}</td></tr>` : ''}${i.paid ? `<tr><td>Total</td><td class="n">${n(i.total)}</td></tr><tr><td>Paid</td><td class="n">${n(i.paid)}</td></tr>` : ''}<tr class="big"><td>To pay, TZS</td><td class="n">${n(i.total - i.paid)}</td></tr></tbody></table>
${i.notes ? `<p class="pre" style="margin-top:16px">${esc(i.notes)}</p>` : ''}${c.bank_details ? `<h2 style="margin-top:20px">How to pay</h2><p class="pre">${esc(c.bank_details)}</p>` : ''}`;

const Clients: React.FC<{ companyId: string; tab: 'clients' | 'invoices' }> = ({ companyId, tab }) => {
  const [data, setData] = useState<{ clients: Client[]; sites: SiteRow[] } | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [editing, setEditing] = useState<Client | 'new' | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [making, setMaking] = useState<'monthly' | 'one' | null>(null);
  const [details, setDetails] = useState(false);
  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([api.get<{ clients: Client[]; sites: SiteRow[] }>(`/clients?company_id=${companyId}`), api.get<Invoice[]>(`/invoices?company_id=${companyId}`), api.get<CompanyDetails>(`/finance/company?company_id=${companyId}`)]);
    const bad = [a, b, c].find(x => x.error); if (bad) notify('error', bad.error!);
    setData(a.data || { clients: [], sites: [] }); setInvoices(b.data || []); setCompany(c.data || null);
  }, [companyId]);
  useEffect(() => { setData(null); load(); }, [load]);
  const put = (i: Invoice) => { setInvoices(l => (l.some(x => x.id === i.id) ? l.map(x => (x.id === i.id ? i : x)) : [i, ...l])); load(); };
  const monthly = (c: Client) => (data?.sites || []).filter(s => s.client_id === c.id).reduce((a, s) => a + (s.posts || s.guards) * Number(s.rate_per_guard || 0), 0);
  const cf = useDataFilter<Client>(data?.clients || [], { id: 'clients', search: c => `${c.name} ${c.contact_name || ''} ${c.phone || ''}`, facets: [{ key: 'state', label: 'Status', get: c => (c.is_active ? 'now' : 'past'), format: v => (v === 'now' ? 'Client now' : 'Past client') }], sorts: [{ key: 'name', label: 'Name', get: c => c.name }, { key: 'owed', label: 'Owes', get: c => c.owed, desc: true }] });
  const invf = useDataFilter<Invoice>(invoices, { id: 'invoices', search: i => `${i.number} ${i.client_name}`, facets: [{ key: 'state', label: 'Status', get: i => stateOf(i), format: v => STATE[v]?.[0] || v, order: ['draft', 'sent', 'part', 'overdue', 'paid', 'void'] }, { key: 'client', label: 'Client', get: i => i.client_name }], date: { label: 'Date', get: i => i.issue_date }, sorts: [{ key: 'date', label: 'Date', get: i => `${i.issue_date}${i.number}`, desc: true }, { key: 'total', label: 'Total', get: i => i.total, desc: true }, { key: 'owed', label: 'Still owed', get: i => i.total - i.paid, desc: true }] });
  const ccols: Column<Client>[] = [
    { key: 'name', header: 'Client', sort: 'name', mobile: 'title', cell: c => <div><p className="font-semibold">{c.name}</p><p className="text-sm text-slate-600">{[c.contact_name, c.phone].filter(Boolean).join(', ') || 'No contact'}</p></div> },
    { key: 'sites', header: 'Sites', cell: c => (data!.sites.filter(s => s.client_id === c.id).map(s => s.name).join(', ') || <Badge tone="warn">No site yet</Badge>) },
    { key: 'monthly', header: 'Each month', align: 'right', cell: c => n(monthly(c)) },
    { key: 'owed', header: 'Owes, TZS', sort: 'owed', align: 'right', cell: c => <span className={c.overdue > 0 ? 'text-red-700 font-semibold' : ''}>{n(c.owed)}</span> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: c => <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(c)}>Edit</button> },
  ];
  const icols: Column<Invoice>[] = [
    { key: 'number', header: 'Invoice', sort: 'date', mobile: 'title', cell: i => <div><p className="font-semibold">{i.number}</p><p className="text-sm text-slate-600">{formatDate(i.issue_date)}{i.month ? `, for ${monthName(i.month)}` : ''}</p></div> },
    { key: 'client', header: 'Client', cell: i => i.client_name }, { key: 'state', header: 'Status', cell: i => <Badge tone={STATE[stateOf(i)][1]}>{STATE[stateOf(i)][0]}</Badge> }, { key: 'due', header: 'Due', cell: i => formatDate(i.due_date) },
    { key: 'total', header: 'Total, TZS', sort: 'total', align: 'right', cell: i => n(i.total) }, { key: 'owed', header: 'Still owed', sort: 'owed', align: 'right', cell: i => n(i.status === 'void' ? 0 : i.total - i.paid) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: i => <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpened(i.id)}>Open</button> },
  ];
  if (!data) return <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
  const live = invoices.filter(i => i.status === 'sent'), month = recentMonths(1)[0], got = invoices.flatMap(i => i.payments).filter(p => p.paid_on.startsWith(month)).reduce((a, p) => a + p.amount, 0);
  const inv = invoices.find(i => i.id === opened);
  return (
    <div className="space-y-5">
      {tab === 'clients' ? <>
        <PageHeader title="Clients" description="Who pays for each site, and how much for one guard each month."><button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus className="w-4 h-4" />Add client</button></PageHeader>
        {data.sites.some(s => !s.client_id) && data.clients.length > 0 && <p className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">No client pays for {data.sites.filter(s => !s.client_id).map(s => s.name).join(', ')}. Edit a client to add the site.</p>}
        <FilterBar f={cf} placeholder="Search client or contact" onExport={() => exportCsv('clients', ['Client', 'Contact', 'Phone', 'Email', 'TIN', 'VRN', 'Each month', 'Owes'], cf.filtered.map(c => [c.name, c.contact_name, c.phone, c.email, c.tin, c.vrn, monthly(c), c.owed]))} />
        <DataTable f={cf} columns={ccols} rowKey={c => c.id} noun="clients" emptyTitle="No clients yet" emptyHint="Add a client, choose their sites and set the price. Invoices are then made for you." />
      </> : <>
        <PageHeader title="Invoices" description="What clients owe you and what they have paid.">
          <button type="button" className="btn btn-secondary" onClick={() => setDetails(true)}>Company details</button>
          <button type="button" className="btn btn-secondary" disabled={!data.clients.length} onClick={() => setMaking('one')}>One-off invoice</button>
          <button type="button" className="btn btn-primary" disabled={!data.clients.length} onClick={() => setMaking('monthly')}>Make monthly invoices</button>
        </PageHeader>
        <StatStrip items={[{ label: 'Clients owe you', value: n(live.reduce((a, i) => a + i.total - i.paid, 0)), note: `TZS, ${live.length} ${live.length === 1 ? 'invoice' : 'invoices'}` }, { label: 'Overdue', value: n(live.filter(i => i.overdue).reduce((a, i) => a + i.total - i.paid, 0)), alert: live.some(i => i.overdue), note: `${live.filter(i => i.overdue).length} past the due date` }, { label: 'Received this month', value: n(got) }, { label: 'Drafts to send', value: invoices.filter(i => i.status === 'draft').length }]} />
        <FilterBar f={invf} placeholder="Search number or client" onExport={() => exportCsv('invoices', ['Number', 'Client', 'Month', 'Date', 'Due', 'Status', 'Before VAT', 'VAT', 'Total', 'Paid', 'Still owed'], invf.filtered.map(i => [i.number, i.client_name, i.month, i.issue_date, i.due_date, STATE[stateOf(i)][0], i.subtotal, i.vat, i.total, i.paid, i.status === 'void' ? 0 : i.total - i.paid]))} />
        <DataTable f={invf} columns={icols} rowKey={i => i.id} noun="invoices" emptyTitle="No invoices yet" emptyHint={data.clients.length ? 'Make the monthly invoices. They start as drafts for you to check.' : 'Add a client on the Clients page first.'} />
      </>}
      {editing && <ClientModal client={editing === 'new' ? null : editing} sites={data.sites} clients={data.clients} companyId={companyId} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {making === 'monthly' && <MonthlyModal companyId={companyId} onClose={() => setMaking(null)} onDone={load} />}
      {making === 'one' && <EditInvoice clients={data.clients.filter(c => c.is_active)} vat={!!company?.charges_vat} onClose={() => setMaking(null)} onSaved={i => { put(i); setMaking(null); setOpened(i.id); }} />}
      {details && company && <DetailsModal company={company} onClose={() => setDetails(false)} onSaved={c => { setCompany(c); setDetails(false); }} />}
      {inv && company && <InvoiceModal invoice={inv} company={company} onClose={() => setOpened(null)} onChange={put} />}
    </div>
  );
};

interface Login { id: string; full_name: string; email: string; phone?: string; is_active: boolean }
/** People at the client who can sign in. They see only their own sites. */
const Logins: React.FC<{ client: Client }> = ({ client }) => {
  const [rows, setRows] = useState<Login[] | null>(null), [v, setV] = useState<{ full_name: string; email: string; phone: string; password: string } | null>(null), [reset, setReset] = useState<{ id: string; password: string } | null>(null), [busy, setBusy] = useState(false);
  const url = `/clients/${client.id}/logins`, load = () => api.get<Login[]>(url).then(r => setRows(r.data || []));
  useEffect(() => { load(); }, [client.id]);
  const run = async (req: Promise<any>, done: string) => { setBusy(true); const r = await req; setBusy(false); if (r.error) { notify('error', r.error); return false; } notify('success', done); load(); return true; };
  return <section className="mt-6 pt-5 border-t border-slate-200 space-y-3">
    <div className="flex items-center justify-between gap-3"><h3 className="text-lg">Client sign-ins</h3>{!v && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setV({ full_name: String(client.contact_name || ''), email: String(client.email || ''), phone: String(client.phone || ''), password: '' })}>Add sign-in</button>}</div>
    <p className="text-slate-600">They see the guards at their sites, patrols and invoices, and can report a problem with photos.</p>
    {v && <form className="p-4 rounded-lg bg-slate-50 border border-slate-200 grid sm:grid-cols-2 gap-3" onSubmit={async e => { e.preventDefault(); if (await run(api.post(url, v), 'Sign-in made. Give them the email and password.')) setV(null); }}>
      {([['full_name', 'Full name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel'], ['password', 'First password, 8 or more', 'text']] as const).map(([k, l, t]) => <label key={k} className="block"><span className="field-label">{l}</span><input type={t} required={k !== 'phone'} minLength={k === 'password' ? 8 : undefined} autoComplete="off" className="field" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}
      <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn btn-secondary" onClick={() => setV(null)}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>Make sign-in</button></div></form>}
    {rows && rows.length > 0 && <ul className="divide-y divide-slate-200 border-y border-slate-200">{rows.map(p => <li key={p.id} className="py-2.5 flex flex-wrap items-center gap-2"><span className="grow min-w-40"><span className="font-medium">{p.full_name}</span><span className="block text-slate-600">{p.email}{p.is_active ? '' : ', closed'}</span></span>
      {reset?.id === p.id ? <form className="flex gap-2" onSubmit={async e => { e.preventDefault(); if (await run(api.patch(`${url}/${p.id}`, { password: reset.password }), 'Password set.')) setReset(null); }}><input aria-label="New password" required minLength={8} autoFocus autoComplete="off" className="field w-44!" placeholder="New password" value={reset.password} onChange={e => setReset({ ...reset, password: e.target.value })} /><button type="submit" className="btn btn-primary" disabled={busy}>Set</button></form>
        : <><button type="button" className="btn btn-secondary btn-sm" onClick={() => setReset({ id: p.id, password: '' })}>Set password</button><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(api.patch(`${url}/${p.id}`, { is_active: !p.is_active }), p.is_active ? 'Sign-in closed.' : 'Sign-in open again.')}>{p.is_active ? 'Close' : 'Open again'}</button></>}</li>)}</ul>}
  </section>;
};

const ClientModal: React.FC<{ client: Client | null; sites: SiteRow[]; clients: Client[]; companyId: string; onClose: () => void; onSaved: () => void }> = ({ client, sites, clients, companyId, onClose, onSaved }) => {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(['name', 'contact_name', 'phone', 'email', 'address', 'tin', 'vrn'].map(k => [k, String((client as any)?.[k] || '')])));
  const [active, setActive] = useState(client?.is_active ?? true);
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(sites.filter(s => client && s.client_id === client.id).map(s => [s.id, String(s.rate_per_guard ?? '')])));
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const body = { ...v, is_active: active, company_id: companyId, sites: Object.entries(picked).map(([id, rate_per_guard]) => ({ id, rate_per_guard })) };
    const r = client ? await api.patch(`/clients/${client.id}`, body) : await api.post('/clients', body);
    setBusy(false); if (r.error) return notify('error', r.error);
    notify('success', 'Client saved.'); onSaved();
  };
  const field = (k: string, label: string, props: any = {}) => <label className="block"><span className="field-label">{label}</span><input className="field" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} {...props} /></label>;
  return <Modal title={client ? client.name : 'Add client'} size="md" onClose={onClose} footer={<>{client && <button type="button" className="btn btn-ghost text-red-700! mr-auto" onClick={() => setRemoving(true)}>Delete</button>}<button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="client" className="btn btn-primary" disabled={busy}>Save client</button></>}>
    <form id="client" className="space-y-5" onSubmit={save}>
      <div className="grid sm:grid-cols-2 gap-3">{field('name', 'Client name', { required: true })}{field('contact_name', 'Contact person')}{field('phone', 'Phone', { type: 'tel' })}{field('email', 'Email', { type: 'email' })}{field('tin', 'TIN')}{field('vrn', 'VRN')}</div>
      {field('address', 'Address')}
      <fieldset><legend className="text-lg font-display font-semibold">Sites they pay for</legend><p className="text-slate-600 mb-2">The invoice is the price times the guards the site needs.</p>
        {sites.length ? <ul className="divide-y divide-slate-200 border-y border-slate-200">{sites.map(s => { const other = s.client_id && s.client_id !== client?.id ? clients.find(c => c.id === s.client_id)?.name || 'another client' : ''; const on = s.id in picked; return <li key={s.id} className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2.5 grow min-w-48"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" disabled={!!other} checked={on} onChange={e => setPicked(p => { const q = { ...p }; if (e.target.checked) q[s.id] = String(s.rate_per_guard ?? ''); else delete q[s.id]; return q; })} /><span><span className="font-medium">{s.name}</span><span className="block text-sm text-slate-600">{other ? `Paid for by ${other}` : s.posts ? `${s.posts} guards needed` : s.guards ? `${s.guards} guards there now` : 'Guards needed not set'}</span></span></label>
          {on && <label className="w-full sm:w-52"><span className="sr-only">Price for one guard each month at {s.name}</span><input className="field tabular-nums" inputMode="numeric" placeholder="TZS for one guard, a month" value={picked[s.id]} onChange={e => setPicked({ ...picked, [s.id]: e.target.value.replace(/\D/g, '') })} /></label>}</li>; })}</ul> : <p>Add a site on the Sites page first.</p>}
      </fieldset>
      {client && <label className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={active} onChange={e => setActive(e.target.checked)} />Still a client. Untick to stop monthly invoices.</label>}
    </form>
    {client && <Logins client={client} />}
    {removing && <ConfirmModal title={`Delete ${client!.name}?`} body="Their sites stay, without a client. A client with invoices cannot be deleted." confirmLabel="Delete client" onClose={() => setRemoving(false)} onConfirm={async () => { const r = await api.delete(`/clients/${client!.id}`); if (r.error) return notify('error', r.error); notify('success', 'Client deleted.'); onSaved(); }} />}
  </Modal>;
};

const MonthlyModal: React.FC<{ companyId: string; onClose: () => void; onDone: () => void }> = ({ companyId, onClose, onDone }) => {
  const [month, setMonth] = useState(recentMonths(1)[0]);
  const [out, setOut] = useState<{ made: number; skipped: Array<{ client: string; why: string }> } | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const r = await api.post<any>('/invoices/monthly', { month, company_id: companyId }); setBusy(false); if (!r.data) return notify('error', r.error || 'Nothing was made.'); setOut(r.data); onDone(); };
  return <Modal title="Make monthly invoices" onClose={onClose} footer={out ? <button type="button" data-autofocus className="btn btn-primary" onClick={onClose}>Done</button> : <><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={go}>Make drafts</button></>}>
    {out ? <div className="space-y-3"><p className="text-lg font-semibold">{out.made ? `${out.made} ${out.made === 1 ? 'draft' : 'drafts'} made for ${monthName(month)}` : 'No new invoices'}</p>{out.made > 0 && <p>Open each one, check it, then mark it as sent.</p>}{out.skipped.length > 0 && <ul className="divide-y divide-slate-200 border-t border-slate-200">{out.skipped.map(s => <li key={s.client} className="py-2"><span className="font-medium">{s.client}</span><span className="block text-slate-600">{s.why}</span></li>)}</ul>}{!out.made && !out.skipped.length && <p>No client has a site yet. Edit a client and choose their sites.</p>}</div>
      : <div className="space-y-3"><label className="block"><span className="field-label">Month</span><select className="field" value={month} onChange={e => setMonth(e.target.value)}>{recentMonths().map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select></label><p className="text-slate-600">One draft for each client, with a line for every site they pay for. A client never gets two for the same month.</p></div>}
  </Modal>;
};

const EditInvoice: React.FC<{ invoice?: Invoice; clients: Client[]; vat: boolean; onClose: () => void; onSaved: (i: Invoice) => void }> = ({ invoice, clients, vat, onClose, onSaved }) => {
  const [client, setClient] = useState(invoice?.client_id || (clients.length === 1 ? clients[0].id : ''));
  const [lines, setLines] = useState<Array<{ text: string; qty: string; price: string }>>(invoice ? invoice.lines.map(l => ({ text: l.text, qty: String(l.qty), price: String(l.price) })) : [{ text: '', qty: '1', price: '' }]);
  const [v, setV] = useState({ issue_date: invoice?.issue_date || isoDay(), due_date: invoice?.due_date || isoDay(Date.now() + 30 * 86400000), notes: invoice?.notes || '' });
  const [charge, setCharge] = useState(invoice ? invoice.vat_rate > 0 : vat);
  const [busy, setBusy] = useState(false);
  const sub = lines.reduce((a, l) => a + Number(l.qty || 0) * Number(l.price || 0), 0), tax = charge ? Math.round(sub * 0.18) : 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const body = { ...v, client_id: client, lines, charge_vat: charge };
    let r = invoice ? await api.patch<Invoice>(`/invoices/${invoice.id}`, body) : await api.post<Invoice>('/invoices', body);
    if (!invoice && r.data && charge !== vat) r = await api.patch<Invoice>(`/invoices/${r.data.id}`, body);
    setBusy(false); if (!r.data) return notify('error', r.error || 'That was not saved.');
    onSaved(r.data);
  };
  const set = (i: number, p: Partial<(typeof lines)[0]>) => setLines(l => l.map((x, k) => (k === i ? { ...x, ...p } : x)));
  return <Modal title={invoice ? `Edit ${invoice.number}` : 'One-off invoice'} size="md" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="invoice" className="btn btn-primary" disabled={busy}>Save draft</button></>}>
    <form id="invoice" className="space-y-4" onSubmit={save}>
      {!invoice && <label className="block"><span className="field-label">Client</span><select required className="field" value={client} onChange={e => setClient(e.target.value)}><option value="">Choose a client</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <div className="grid grid-cols-2 gap-3"><label><span className="field-label">Invoice date</span><input type="date" required className="field min-w-0" value={v.issue_date} onChange={e => setV({ ...v, issue_date: e.target.value })} /></label><label><span className="field-label">Due date</span><input type="date" required min={v.issue_date} className="field min-w-0" value={v.due_date} onChange={e => setV({ ...v, due_date: e.target.value })} /></label></div>
      <div className="space-y-3">{lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_1fr_auto] sm:grid-cols-[minmax(0,1fr)_5.5rem_9rem_auto] gap-2 items-end border-b border-slate-200 pb-3">
        <label className="col-span-3 sm:col-span-1"><span className="field-label">Description</span><input required className="field" value={l.text} onChange={e => set(i, { text: e.target.value })} /></label>
        <label><span className="field-label">Quantity</span><input required className="field tabular-nums" inputMode="numeric" value={l.qty} onChange={e => set(i, { qty: e.target.value.replace(/\D/g, '') })} /></label>
        <label><span className="field-label">Price, TZS</span><input required className="field tabular-nums" inputMode="numeric" value={l.price} onChange={e => set(i, { price: e.target.value.replace(/\D/g, '') })} /></label>
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(x => x.filter((_, k) => k !== i))}><Trash2 className="w-4 h-4" /></button></div>)}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines(l => [...l, { text: '', qty: '1', price: '' }])}><Plus className="w-4 h-4" />Add a line</button></div>
      <label className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={charge} onChange={e => setCharge(e.target.checked)} />Add 18% VAT</label>
      <label className="block"><span className="field-label">Note for the client</span><textarea rows={2} className="field" value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} /></label>
      <p className="text-right text-lg font-semibold tabular-nums">{formatTZS(sub + tax)}{tax > 0 && <span className="block text-sm font-normal text-slate-600">with {n(tax)} VAT</span>}</p>
    </form>
  </Modal>;
};

const InvoiceModal: React.FC<{ invoice: Invoice; company: CompanyDetails; onClose: () => void; onChange: (i: Invoice) => void }> = ({ invoice: i, company, onClose, onChange }) => {
  const [mode, setMode] = useState<'edit' | 'pay' | null>(null);
  const [ask, setAsk] = useState<'sent' | 'void' | null>(null);
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState({ amount: String(i.total - i.paid), paid_on: isoDay(), method: 'Bank', reference: '' });
  const send = async (p: Promise<{ data?: Invoice; error?: string }>, ok: string) => { setBusy(true); const r = await p; setBusy(false); if (!r.data) { notify('error', r.error || 'That was not saved.'); return; } notify('success', ok); onChange(r.data); setMode(null); };
  if (mode === 'edit') return <EditInvoice invoice={i} clients={[]} vat={false} onClose={() => setMode(null)} onSaved={x => { onChange(x); setMode(null); }} />;
  const left = i.total - i.paid;
  return <Modal title={i.number} description={`${i.client_name}${i.month ? `, ${monthName(i.month)}` : ''}`} size="md" onClose={onClose} footer={mode === 'pay' ? <><button type="button" className="btn btn-secondary" onClick={() => setMode(null)}>Back</button><button type="submit" form="pay" className="btn btn-primary" disabled={busy}>Save payment</button></> : <div className="flex flex-wrap justify-end gap-2 w-full">
      {['draft', 'sent'].includes(i.status) && !i.paid && <button type="button" className="btn btn-ghost text-red-700! mr-auto" onClick={() => setAsk('void')}>Cancel invoice</button>}
      {i.status === 'sent' && !i.paid && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => send(api.patch<Invoice>(`/invoices/${i.id}`, { status: 'draft' }), 'It is a draft again.')}>Back to draft</button>}
      <button type="button" className="btn btn-secondary" onClick={() => printPage(`${i.number} ${i.client_name}`, invoiceHtml(i, company))}><Printer className="w-4 h-4" />Print or PDF</button>
      {i.status === 'draft' && <><button type="button" className="btn btn-secondary" onClick={() => setMode('edit')}>Edit</button><button type="button" className="btn btn-primary" onClick={() => setAsk('sent')}>Mark as sent</button></>}
      {i.status === 'sent' && <button type="button" className="btn btn-primary" onClick={() => { setPay(p => ({ ...p, amount: String(left) })); setMode('pay'); }}>Record payment</button>}</div>}>
    {mode === 'pay' ? <form id="pay" className="space-y-4" onSubmit={e => { e.preventDefault(); send(api.post<Invoice>(`/invoices/${i.id}/payments`, pay), 'Payment saved.'); }}>
      <label className="block"><span className="field-label">Amount received, TZS</span><input required className="field tabular-nums" inputMode="numeric" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value.replace(/\D/g, '') })} /><span className="text-sm text-slate-600">{n(left)} is still owed</span></label>
      <div className="grid grid-cols-2 gap-3"><label><span className="field-label">Date</span><input type="date" required max={isoDay()} className="field min-w-0" value={pay.paid_on} onChange={e => setPay({ ...pay, paid_on: e.target.value })} /></label><label><span className="field-label">How</span><select className="field" value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}>{['Bank', 'Mobile money', 'Cash', 'Cheque'].map(m => <option key={m}>{m}</option>)}</select></label></div>
      <label className="block"><span className="field-label">Reference</span><input className="field" value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} /></label>
    </form> : <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><Badge tone={STATE[stateOf(i)][1]}>{STATE[stateOf(i)][0]}</Badge><span>Date {formatDate(i.issue_date)}</span><span>Due {formatDate(i.due_date)}</span></div>
      <table className="w-full text-[15px]"><thead><tr className="text-left text-sm text-slate-600 border-b border-slate-300"><th className="py-2 font-semibold">Description</th><th className="py-2 pl-3 text-right font-semibold">Qty</th><th className="py-2 pl-3 text-right font-semibold hidden sm:table-cell">Price</th><th className="py-2 pl-3 text-right font-semibold">Amount</th></tr></thead><tbody className="divide-y divide-slate-200">{i.lines.map((l, k) => <tr key={k}><td className="py-2">{l.text}</td><td className="py-2 pl-3 text-right tabular-nums">{n(l.qty)}</td><td className="py-2 pl-3 text-right tabular-nums hidden sm:table-cell">{n(l.price)}</td><td className="py-2 pl-3 text-right tabular-nums">{n(l.qty * l.price)}</td></tr>)}</tbody></table>
      <dl className="ml-auto max-w-xs space-y-1 tabular-nums">{([['Before VAT', i.subtotal, i.vat > 0], [`VAT ${i.vat_rate}%`, i.vat, i.vat > 0], ['Total', i.total, true], ['Paid', i.paid, i.paid > 0], ['Still owed', left, i.paid > 0 && i.status !== 'void']] as Array<[string, number, boolean]>).filter(x => x[2]).map(([l, x]) => <div key={l} className="flex justify-between gap-6"><dt className="text-slate-600">{l}</dt><dd className={l === 'Total' || l === 'Still owed' ? 'font-semibold' : ''}>{n(x)}</dd></div>)}</dl>
      {i.notes && <p className="whitespace-pre-wrap">{i.notes}</p>}
      {i.payments.length > 0 && <section><h3 className="text-lg">Payments</h3><ul className="divide-y divide-slate-200">{i.payments.map(p => <li key={p.id} className="py-2 flex items-center gap-3"><span className="grow">{formatDate(p.paid_on)}, {p.method}{p.reference ? `, ${p.reference}` : ''}<span className="block text-sm text-slate-600">Saved by {p.recorded_by}</span></span><span className="tabular-nums font-semibold">{n(p.amount)}</span><button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove payment of ${n(p.amount)}`} disabled={busy} onClick={() => send(api.delete<Invoice>(`/invoices/${i.id}/payments/${p.id}`), 'Payment removed.')}><Trash2 className="w-4 h-4" /></button></li>)}</ul></section>}
      {i.status === 'draft' && !company.bank_details && <p className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">Your bank details are missing, so the client will not see how to pay. Add them under Company details.</p>}
    </div>}
    {ask && <ConfirmModal danger={ask === 'void'} title={ask === 'void' ? 'Cancel this invoice?' : 'Mark as sent?'} body={ask === 'void' ? 'It stays in the list as cancelled and the client owes nothing for it.' : 'AMINI does not send it for you. Print it or save it as a PDF, then send it to the client. The figures lock.'} confirmLabel={ask === 'void' ? 'Cancel invoice' : 'Mark as sent'} onClose={() => setAsk(null)} onConfirm={() => send(api.patch<Invoice>(`/invoices/${i.id}`, { status: ask }), ask === 'void' ? 'Invoice cancelled.' : 'Marked as sent.')} />}
  </Modal>;
};

const DetailsModal: React.FC<{ company: CompanyDetails; onClose: () => void; onSaved: (c: CompanyDetails) => void }> = ({ company, onClose, onSaved }) => {
  const [v, setV] = useState<any>({ address: company.address || '', phone: company.phone || '', tin: company.tin || '', vrn: company.vrn || '', bank_details: company.bank_details || '', charges_vat: !!company.charges_vat });
  const [busy, setBusy] = useState(false);
  return <Modal title="Company details" description="Printed at the top and bottom of every invoice." onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="details" className="btn btn-primary" disabled={busy}>Save details</button></>}>
    <form id="details" className="space-y-4" onSubmit={async e => { e.preventDefault(); setBusy(true); const r = await api.patch<CompanyDetails>('/finance/company', { ...v, company_id: company.id }); setBusy(false); if (!r.data) return notify('error', r.error || 'That was not saved.'); notify('success', 'Details saved.'); onSaved(r.data); }}>
      {[['address', 'Address'], ['phone', 'Phone'], ['tin', 'TIN'], ['vrn', 'VRN, if you charge VAT']].map(([k, l]) => <label key={k} className="block"><span className="field-label">{l}</span><input className="field" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}
      <label className="block"><span className="field-label">How clients pay you</span><textarea rows={3} className="field" placeholder="Bank, account name and number" value={v.bank_details} onChange={e => setV({ ...v, bank_details: e.target.value })} /></label>
      <label className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={v.charges_vat} onChange={e => setV({ ...v, charges_vat: e.target.checked })} />We are registered for VAT. Add 18% to new invoices.</label>
    </form>
  </Modal>;
};
export default Clients;
