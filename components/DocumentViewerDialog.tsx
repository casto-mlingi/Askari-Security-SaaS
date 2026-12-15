import React, { useEffect, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { fileName, fileUrl } from '../services/api';

interface Props { isOpen: boolean; onClose: () => void; url: string; title: string }

const DocumentViewerDialog: React.FC<Props> = ({ isOpen, onClose, url: stored, title }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    setFailed(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [isOpen, stored]);
  if (!isOpen) return null;
  const url = fileUrl(stored), pdf = /\.pdf$/i.test(fileName(stored));
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[10000] bg-slate-950/70 flex flex-col p-0 sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white w-full max-w-5xl mx-auto h-full flex flex-col sm:rounded-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-4 h-14 border-b border-slate-200 shrink-0"><h2 className="text-lg grow truncate">{title}</h2>
          <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm"><ExternalLink className="w-4 h-4" />Open in new tab</a>
          <button type="button" autoFocus onClick={onClose} aria-label="Close" className="btn btn-ghost btn-icon"><X className="w-5 h-5" /></button></div>
        <div className="grow min-h-0 bg-slate-100 grid place-items-center overflow-auto">
          {!stored || failed ? <p className="p-8 text-center text-slate-700">This file could not be opened. It may have been removed, or your sign-in has ended.</p>
            : pdf ? <iframe src={url} title={title} className="w-full h-full" /> : <img src={url} alt={title} onError={() => setFailed(true)} className="max-w-full max-h-full object-contain" />}
        </div>
      </div>
    </div>
  );
};
export default DocumentViewerDialog;
