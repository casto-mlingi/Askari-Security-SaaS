import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../services/api';
import { Badge, notify } from './ui';
import { exportCsv } from './ui/filters';

interface Row { line: number; full_name: string; nida_number: string; phone: string; dob: string; gender: string; email: string; problem?: string; saved?: boolean }
const HEADERS: Array<[keyof Row, RegExp]> = [['full_name', /name|jina/], ['nida_number', /nida|id ?number/], ['phone', /phone|simu|mobile/], ['dob', /birth|dob|kuzaliwa/], ['gender', /gender|sex|jinsia/], ['email', /e-?mail|barua/]];

/** Reads comma or semicolon files, including quoted cells with line breaks, as Excel saves them. */
function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, ''), firstLine = t.split('\n')[0], sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const out: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(x => x.trim()));
}
const isoDate = (v: string) => { let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };

const BulkImport: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const good = (rows || []).filter(r => !r.problem && !r.saved), saved = (rows || []).filter(r => r.saved).length;

  const read = async (file?: File) => {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) return notify('error', 'Save the list as CSV first. In Excel: File, Save As, CSV UTF-8.');
    const table = parseCsv(await file.text()), head = (table[0] || []).map(h => h.trim().toLowerCase());
    const at = Object.fromEntries(HEADERS.map(([k, re]) => [k, head.findIndex(h => re.test(h))])) as Record<string, number>;
    if (at.full_name < 0 || at.nida_number < 0) return notify('error', 'The first row needs the headings Full name and NIDA number.');
    const seen = new Set<string>(), cell = (r: string[], k: string) => (at[k] >= 0 ? (r[at[k]] || '').trim() : '');
    setRows(table.slice(1, 2001).map((r, i) => {
      const nida = cell(r, 'nida_number').replace(/\D/g, ''), phone = cell(r, 'phone').replace(/[\s-]/g, ''), born = cell(r, 'dob'), g = cell(r, 'gender').toLowerCase();
      const row: Row = { line: i + 2, full_name: cell(r, 'full_name'), nida_number: nida, phone: /^[67]\d{8}$/.test(phone) ? `0${phone}` : phone, dob: isoDate(born) || (nida.length === 20 ? isoDate(`${nida.slice(0, 4)}-${nida.slice(4, 6)}-${nida.slice(6, 8)}`) : ''), gender: /^(m|me|male)/.test(g) ? 'male' : /^(f|ke|k|female)/.test(g) ? 'female' : '', email: cell(r, 'email').toLowerCase() };
      row.problem = !row.full_name ? 'No name' : /e\+/i.test(cell(r, 'nida_number')) ? 'Excel cut this NIDA short. Format the column as Text and save again' : nida.length !== 20 ? 'NIDA must have 20 digits' : seen.has(nida) ? 'Same NIDA twice in this file' : row.phone && !/^(\+?255|0)[67]\d{8}$/.test(row.phone) ? 'Phone is not valid' : born && !isoDate(born) ? 'Date of birth is not clear' : undefined;
      seen.add(nida);
      return row;
    }));
  };
  const send = async () => {
    setBusy(true);
    const r = await api.post<{ results: Array<{ line: number; ok: boolean; problem?: string }> }>('/guards/bulk', { guards: good });
    setBusy(false);
    if (!r.data) return notify('error', r.error || 'Nothing was imported.');
    const by = new Map(r.data.results.map(x => [x.line, x])), n = r.data.results.filter(x => x.ok).length;
    setRows(list => list!.map(x => { const o = by.get(x.line); return o ? { ...x, saved: o.ok, problem: o.problem } : x; }));
    notify(n === good.length ? 'success' : 'warning', `${n} of ${good.length} guards imported.`);
    if (n) onDone();
  };
  return (
    <div className="panel">
      <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <div><h2 className="text-xl">Import a list</h2><p className="text-slate-600">A CSV file with one guard on each row. You can add their documents afterwards.</p></div>
        <button type="button" className="btn btn-secondary" onClick={() => exportCsv('guard-list-template', ['Full name', 'NIDA number', 'Phone', 'Date of birth', 'Gender', 'Email'], [])}>Download a blank list</button>
      </div>
      {!rows ? <label className="m-5 h-44 rounded-xl border border-dashed border-slate-400 grid place-items-center text-center cursor-pointer hover:bg-slate-50 focus-within:outline-2 outline-primary"><input type="file" accept=".csv,.txt" className="sr-only" onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} /><span><Upload className="w-6 h-6 mx-auto text-slate-500" /><span className="block font-semibold mt-2">Choose a CSV file</span><span className="block text-slate-600">Up to 2,000 guards</span></span></label>
        : <div>
          <div className="px-5 py-3 flex flex-wrap items-center gap-3"><p className="grow">{saved ? `${saved} imported. ` : ''}{good.length} ready, {rows.filter(r => r.problem).length} with a problem.</p><button type="button" className="btn btn-secondary" onClick={() => setRows(null)}>Choose another file</button><button type="button" className="btn btn-primary" disabled={!good.length || busy} onClick={send}>{busy ? 'Importing' : `Import ${good.length} guard${good.length === 1 ? '' : 's'}`}</button></div>
          <div className="overflow-x-auto max-h-[28rem] border-t border-slate-200"><table className="w-full text-[15px]"><thead className="bg-slate-50 sticky top-0"><tr>{['Row', 'Name', 'NIDA number', 'Phone', 'Born', 'State'].map(h => <th key={h} scope="col" className="text-left px-4 h-10 text-sm text-slate-600 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-200">{rows.map(r => <tr key={r.line}><td className="px-4 py-2 tabular-nums">{r.line}</td><td className="px-4 font-medium">{r.full_name}</td><td className="px-4 tabular-nums">{r.nida_number}</td><td className="px-4 tabular-nums">{r.phone}</td><td className="px-4 whitespace-nowrap">{r.dob}</td><td className="px-4">{r.saved ? <Badge tone="good">Imported</Badge> : r.problem ? <span className="text-red-700">{r.problem}</span> : <Badge tone="info">Ready</Badge>}</td></tr>)}</tbody></table></div>
        </div>}
    </div>
  );
};
export default BulkImport;
