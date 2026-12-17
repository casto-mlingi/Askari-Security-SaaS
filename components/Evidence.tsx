import React, { useRef, useState } from 'react';
import { Camera, FileText, X } from 'lucide-react';
import { fileUrl } from '../services/api';
import { uploadToAmini } from '../services/uploadService';
import { notify } from './ui';

const isImage = (f: string) => /\.(jpe?g|png|webp|gif)$/i.test(f);
export const Evidence: React.FC<{ files: string[] }> = ({ files }) => files.length ? <ul className="flex flex-wrap gap-2">{files.map((f, i) => <li key={f + i}><a href={fileUrl(f)} target="_blank" rel="noreferrer" className="block w-20 h-20 rounded-lg border border-slate-300 overflow-hidden bg-slate-50 grid place-items-center text-sm text-primary-dark">{isImage(f) ? <img src={fileUrl(f)} alt={`Evidence ${i + 1}`} className="w-full h-full object-cover" /> : <span className="text-center"><FileText className="w-6 h-6 mx-auto" />File {i + 1}</span>}</a></li>)}</ul> : null;

/** Several photos or PDF files, added one tap at a time. */
export const EvidencePicker: React.FC<{ value: string[]; onChange: (v: string[]) => void; max?: number }> = ({ value, onChange, max = 6 }) => {
  const input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); const done: string[] = [];
    for (const f of [...list].slice(0, max - value.length)) { try { done.push(await uploadToAmini(f)); } catch (e: any) { notify('error', `${f.name}: ${e.message || 'not uploaded'}`); } }
    setBusy(false); onChange([...value, ...done]);
  };
  return <div><input ref={input} type="file" multiple accept="image/*,application/pdf" className="hidden" aria-label="Add photos or files" onChange={e => { add(e.target.files); e.target.value = ''; }} />
    <ul className="flex flex-wrap gap-2">{value.map((f, i) => <li key={f} className="relative w-20 h-20 rounded-lg border border-slate-300 overflow-hidden bg-slate-50 grid place-items-center">{isImage(f) ? <img src={fileUrl(f)} alt={`Evidence ${i + 1}`} className="w-full h-full object-cover" /> : <FileText className="w-6 h-6" />}<button type="button" aria-label={`Remove file ${i + 1}`} className="absolute top-1 right-1 w-7 h-7 rounded-full bg-slate-900/75 text-white grid place-items-center" onClick={() => onChange(value.filter(x => x !== f))}><X className="w-4 h-4" /></button></li>)}
      {value.length < max && <li><button type="button" disabled={busy} className="w-20 h-20 rounded-lg border border-dashed border-slate-400 text-sm text-slate-700 grid place-items-center hover:bg-slate-50" onClick={() => input.current?.click()}><span><Camera className="w-6 h-6 mx-auto" />{busy ? 'Adding' : 'Add'}</span></button></li>}</ul></div>;
};
