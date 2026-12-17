import React, { useMemo, useState } from 'react';
import { Delete, Phone } from 'lucide-react';
import { Company, Guard, Profile, Site } from '../types';
import { api } from '../services/api';
import { Badge, EmptyState, Modal, notify, PageHeader, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface Props { guards: Guard[]; profiles: Profile[]; sites: Site[]; companies: Company[]; role: string; companyId?: string; onGuardChanged: (id: string, u: Partial<Guard>) => void }
interface Row { id: string; name: string; phone?: string; kind: 'Guard' | 'Supervisor'; site: string; hasPin: boolean | null; problem?: string; company_id?: string }
const nine = (p?: string) => String(p || '').replace(/\D/g, '').slice(-9);

const UssdDesk: React.FC<Props> = ({ guards, profiles, sites, companies, role, companyId, onGuardChanged }) => {
  const [view, setView] = useState<'try' | 'people' | 'connect'>('try');
  const [pinFor, setPinFor] = useState<Row | null>(null);
  const [phone, setPhone] = useState('');
  const rows = useMemo<Row[]>(() => {
    const siteName = new Map(sites.map(s => [s.id, s.name])), uses = new Map<string, number>();
    const supervisors = profiles.filter(p => p.role === 'supervisor' && p.is_active !== false);
    [...guards, ...supervisors].forEach(x => { const n = nine(x.phone); if (n.length === 9) uses.set(n, (uses.get(n) || 0) + 1); });
    const problem = (p?: string) => (nine(p).length < 9 ? 'No phone number' : (uses.get(nine(p)) || 0) > 1 ? 'Number used twice' : undefined);
    return [
      ...guards.map(g => ({ id: g.id, name: g.full_name, phone: g.phone, kind: 'Guard' as const, site: siteName.get(g.current_site_id || '') || 'Unassigned', hasPin: !!g.has_ussd_pin, problem: problem(g.phone), company_id: g.company_id })),
      ...supervisors.map(p => ({ id: p.id, name: p.full_name, phone: p.phone, kind: 'Supervisor' as const, site: sites.filter(s => s.supervisor_id === p.id).map(s => s.name).join(', ') || 'No site', hasPin: null, problem: problem(p.phone), company_id: p.company_id })),
    ];
  }, [guards, profiles, sites]);
  const f = useDataFilter<Row>(rows, {
    id: 'ussd', search: r => `${r.name} ${r.phone || ''} ${r.site}`,
    facets: [
      { key: 'ready', label: 'Ready', get: r => (r.problem ? 'problem' : 'ready'), format: v => (v === 'ready' ? 'Can use USSD' : 'Phone number problem') },
      { key: 'kind', label: 'Person', get: r => r.kind }, { key: 'site', label: 'Site', get: r => r.site },
    ],
    sorts: [{ key: 'name', label: 'Name', get: r => r.name }, { key: 'site', label: 'Site', get: r => r.site }],
  });
  const columns: Column<Row>[] = [
    { key: 'name', header: 'Name', sort: 'name', mobile: 'title', cell: r => <div><p className="font-semibold">{r.name}</p><p className="text-sm text-slate-600">{r.kind}</p></div> },
    { key: 'phone', header: 'Phone', cell: r => <span className="tabular-nums">{r.phone || 'Not given'}</span> },
    { key: 'site', header: 'Site', sort: 'site', cell: r => r.site },
    { key: 'ready', header: 'USSD', cell: r => r.problem ? <Badge tone="bad">{r.problem}</Badge> : r.hasPin === null ? <Badge tone="info">Set their PIN</Badge> : r.hasPin ? <Badge tone="good">PIN set</Badge> : <Badge tone="info">Chooses a PIN on first call</Badge> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => <div className="flex @min-[54rem]:justify-end gap-2">{!r.problem && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setPhone(r.phone || ''); setView('try'); }}>Try as them</button>}{(r.kind === 'Guard' || role !== 'control_room') && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPinFor(r)}>{r.kind === 'Guard' ? 'Reset PIN' : 'Set PIN'}</button>}</div> },
  ];
  const bad = rows.filter(r => r.problem).length;

  return (
    <div className="space-y-5">
      <PageHeader title="USSD phones" description="For guards and supervisors without a smartphone. They dial a short code on any phone, with no internet." />
      <Tabs label="USSD section" value={view} onChange={setView} items={[{ id: 'try', label: 'Try it' }, { id: 'people', label: 'Who can use it', count: rows.length - bad }, { id: 'connect', label: 'Get your code' }]} />
      {view === 'try' && <Simulator phone={phone} setPhone={setPhone} companyId={companyId} people={rows.filter(r => !r.problem)} />}
      {view === 'people' && <>
        {bad > 0 && <p className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">{bad} {bad === 1 ? 'person needs' : 'people need'} a phone number of their own before USSD can recognise them.</p>}
        <FilterBar f={f} placeholder="Search name, phone or site" onExport={() => exportCsv('ussd-people', ['Name', 'Role', 'Phone', 'Site', 'Problem'], f.filtered.map(r => [r.name, r.kind, r.phone, r.site, r.problem]))} />
        <DataTable f={f} columns={columns} rowKey={r => r.id} noun="people" emptyTitle="No active guards yet" />
      </>}
      {view === 'connect' && <div className="panel p-5 sm:p-6 max-w-3xl space-y-5">
        <section><h2 className="text-xl">1. Order a code from a USSD provider</h2><p className="mt-1">A provider such as Africa's Talking rents out a shared code, like *384*1234#. A short code of your own goes through TCRA and each network, takes longer and costs more. Ask for Vodacom, Airtel, Tigo (Yas) and Halotel, because your guards use all of them.</p></section>
        <section><h2 className="text-xl">2. Give the provider your address</h2><p className="mt-1">Choose a long secret word and set it on the server as <code className="px-1 bg-slate-100 rounded">USSD_KEY</code>. Then give the provider this address as the callback:</p><p className="mt-2 px-3 py-2.5 rounded-lg bg-slate-100 break-all tabular-nums">https://api.amini.co.tz/api/ussd/YOUR_USSD_KEY</p></section>
        <section><h2 className="text-xl">3. Post each site's number at the gate</h2><p className="mt-1">Every site has a 4-digit number on the Sites page. Guards type it to check in. Change it whenever you think someone is using it away from the site.</p></section>
        <section><h2 className="text-xl">4. Turn on SMS if you want it</h2><p className="mt-1">With <code className="px-1 bg-slate-100 rounded">AT_USERNAME</code> and <code className="px-1 bg-slate-100 rounded">AT_API_KEY</code> set on the server, guards get an SMS when they are given a shift or when leave is answered.</p></section>
        <section><h2 className="text-xl">5. Let guards answer patrol checks</h2><p className="mt-1">Set the code people dial on the server as <code className="px-1 bg-slate-100 rounded">USSD_CODE</code>, for example *384*1234#. Each awake check then tells the guard to dial it, choose 7 and type the 4 numbers in the SMS. To also accept a reply by SMS, rent a two-way SMS number and give the provider this address for incoming messages:</p><p className="mt-2 px-3 py-2.5 rounded-lg bg-slate-100 break-all tabular-nums">https://api.amini.co.tz/api/patrol/sms/YOUR_USSD_KEY</p><p className="mt-2">Buttons are added on the Patrols page. Each one has its own address to paste into the button's settings.</p></section>
      </div>}
      {pinFor && <PinModal row={pinFor} onClose={() => setPinFor(null)} onDone={pin => { if (pinFor.kind === 'Guard') onGuardChanged(pinFor.id, { has_ussd_pin: !!pin }); setPinFor(null); }} />}
    </div>
  );
};

const PinModal: React.FC<{ row: Row; onClose: () => void; onDone: (pin: string) => void }> = ({ row, onClose, onDone }) => {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = row.kind === 'Guard';
  const save = async (value: string) => { setBusy(true); const r = await api.post(`/${guard ? 'guards' : 'profiles'}/${row.id}/ussd-pin`, { pin: value }); setBusy(false); if (r.error) return notify('error', r.error); notify('success', value ? 'PIN saved.' : 'PIN cleared. They choose a new one next time they dial.'); onDone(value); };
  return <Modal title={`${guard ? 'Reset' : 'Set'} PIN`} description={row.name} onClose={onClose} footer={<>{guard && <button type="button" className="btn btn-secondary mr-auto" disabled={busy} onClick={() => save('')}>Let them choose a new one</button>}<button type="button" className="btn btn-primary" disabled={busy || pin.length < 4} onClick={() => save(pin)}>Save PIN</button></>}>
    <label className="block"><span className="field-label">New PIN, 4 to 6 digits</span><input className="field" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label>
    <p className="mt-2 text-slate-600">Five wrong PINs lock the phone out for 30 minutes. Saving a PIN here unlocks it.</p>
  </Modal>;
};

/** A basic phone on screen. It talks to the same menus as a real one, and what it saves is real. */
const Simulator: React.FC<{ phone: string; setPhone: (p: string) => void; companyId?: string; people: Row[] }> = ({ phone, setPhone, companyId, people }) => {
  const [path, setPath] = useState<string[]>([]);
  const [screen, setScreen] = useState<{ message: string; more: boolean } | null>(null);
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (p: string[]) => {
    setBusy(true);
    const r = await api.post<{ message: string; more: boolean }>('/ussd/simulate', { phone, text: p.join('*'), company_id: companyId });
    setBusy(false); setEntry('');
    if (!r.data) return notify('error', r.error || 'No answer.');
    setPath(p); setScreen(r.data);
  };
  const hangUp = () => { setScreen(null); setPath([]); setEntry(''); };
  const key = (k: string) => screen?.more && setEntry(e => (e + k).slice(0, 20));
  return (
    <div className="grid lg:grid-cols-[21rem_minmax(0,1fr)] gap-8 items-start">
      <div className="mx-auto w-full max-w-[21rem] rounded-[2rem] ocean p-5 shadow-xl">
        <div className="rounded-lg bg-[#DCE9D5] text-[#16301B] p-3.5 h-64 flex flex-col" aria-live="polite" data-testid="ussd-screen">
          {screen ? <><p className="whitespace-pre-line text-[15px] leading-[1.35] grow overflow-y-auto">{screen.message}</p>{screen.more ? <p className="border-t border-[#16301B]/40 pt-1.5 tabular-nums h-8">{entry}<span className="animate-pulse">_</span></p> : <p className="border-t border-[#16301B]/40 pt-1.5 text-sm">Call ended</p>}</>
            : <div className="grow grid place-items-center text-center text-[15px]"><p>{phone ? <>Calling from<br /><span className="text-lg font-semibold tabular-nums">{phone}</span></> : 'Choose whose phone this is'}</p></div>}
        </div>
        <div className="grid grid-cols-2 gap-2.5 mt-4">
          <button type="button" className="h-11 rounded-full bg-emerald-600 text-white font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50" disabled={busy || !phone || (!!screen?.more && !entry)} onClick={() => (screen?.more ? send([...path, entry]) : send([]))}><Phone className="w-4 h-4" />{screen?.more ? 'Send' : 'Dial'}</button>
          <button type="button" className="h-11 rounded-full bg-red-700 text-white font-semibold disabled:opacity-50" disabled={!screen} onClick={hangUp}>End</button>
        </div>
        <div className="grid grid-cols-3 gap-2.5 mt-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '<'].map((k, i) => k === '' ? <span key={i} /> : <button key={i} type="button" aria-label={k === '<' ? 'Delete' : k} onClick={() => (k === '<' ? setEntry(e => e.slice(0, -1)) : key(k))} className="h-12 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xl font-semibold grid place-items-center">{k === '<' ? <Delete className="w-5 h-5" /> : k}</button>)}
        </div>
      </div>
      <div className="space-y-5 max-w-xl">
        <div className="panel p-5">
          <label className="block"><span className="field-label">Whose phone?</span><select className="field" value={phone} onChange={e => { hangUp(); setPhone(e.target.value); }}><option value="">Choose a person</option>{people.slice(0, 500).map(p => <option key={p.id} value={p.phone}>{p.name}, {p.kind.toLowerCase()}, {p.phone}</option>)}</select></label>
          {!people.length && <EmptyState title="Nobody can dial yet" hint="Guards need their own phone number on file." />}
          <p className="mt-3 text-slate-700">This phone uses the real menus. A check-in, leave request or alert you send here is saved and appears in the control room.</p>
        </div>
        <div className="panel p-5">
          <h2 className="text-lg">What they can do</h2>
          <dl className="mt-2 space-y-3 text-slate-700">
            <div><dt className="font-semibold text-slate-900">Guards</dt><dd>Check in with the site's number, check out, see the next five shifts, ask for leave, report a problem, read the latest notice and call for help.</dd></div>
            <div><dt className="font-semibold text-slate-900">Supervisors</dt><dd>See how many guards are on post at each site, mark guards here or not here, ask for another guard and call for help.</dd></div>
            <div><dt className="font-semibold text-slate-900">First call</dt><dd>A guard proves who they are with the last 4 digits of their NIDA number, then chooses a PIN. HR sets the PIN for supervisors. Menus are in Swahili, and 9 switches to English.</dd></div>
          </dl>
        </div>
      </div>
    </div>
  );
};
export default UssdDesk;
