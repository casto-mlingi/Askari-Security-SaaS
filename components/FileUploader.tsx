import React, { useState } from 'react';
import { Camera, FileText, Upload } from 'lucide-react';
import { uploadToAmini } from '../services/uploadService';
import { fileName, fileUrl } from '../services/api';
import { cx, notify } from './ui';
import DocumentScanner from './DocumentScanner';

interface FileUploaderProps { label: string; fileUrl?: string; onUpload: (name: string) => void; onRemove: () => void; className?: string; error?: boolean; disabled?: boolean; imagesOnly?: boolean; acceptTypes?: string }

const FileUploader: React.FC<FileUploaderProps> = ({ label, fileUrl: stored, onUpload, onRemove, className = 'md:h-36', error, disabled, imagesOnly, acceptTypes }) => {
  const [scanning, setScanning] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [failed, setFailed] = useState('');
  const pdf = /\.pdf$/i.test(fileName(stored));

  const send = async (file?: File) => {
    if (!file || disabled) return;
    if (imagesOnly && !file.type.startsWith('image/')) return setFailed('Choose a photo, not a document.');
    setFailed(''); setPercent(0);
    try { onUpload(await uploadToAmini(file, setPercent)); }
    catch (e: any) { setFailed(e.message); notify('error', `${label}: ${e.message}`); }
    setPercent(null);
  };
  return (
    <>
      <div className={cx('relative h-28 rounded-xl border overflow-hidden flex items-center justify-center', className, stored ? 'border-slate-300 bg-slate-50' : error || failed ? 'border-dashed border-red-500 bg-red-50' : 'border-dashed border-slate-400 bg-white hover:bg-slate-50')}
        onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!stored && percent === null) send(e.dataTransfer.files?.[0]); }}>
        {percent !== null ? <div role="status" className="w-full px-5 text-center"><p className="text-[15px] font-medium">{percent < 100 ? `Uploading ${percent}%` : 'Saving'}</p><div className="h-2 mt-2 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} /></div></div>
          : stored ? <>
            {pdf ? <FileText className="w-9 h-9 text-slate-500" aria-hidden="true" /> : <img src={fileUrl(stored)} alt={label} className="absolute inset-0 w-full h-full object-cover" />}
            <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-white/95 border-t border-slate-200 px-2 py-1"><span className="grow min-w-0 truncate text-sm font-medium">{label}</span><a href={fileUrl(stored)} target="_blank" rel="noreferrer" className="text-sm font-semibold text-primary-dark px-1.5 py-1">Open</a>{!disabled && <button type="button" onClick={onRemove} className="text-sm font-semibold text-red-700 px-1.5 py-1">Remove</button>}</div>
          </> : <div className="relative w-full h-full flex flex-col items-center justify-center text-center p-2 gap-1">
            {!disabled && <input type="file" aria-label={label} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" accept={acceptTypes || (imagesOnly ? 'image/*' : 'image/*,.pdf')} onChange={e => { send(e.target.files?.[0]); e.target.value = ''; }} />}
            <Upload className="w-5 h-5 text-slate-500" aria-hidden="true" /><span className={cx('text-[15px] font-medium leading-tight', (error || failed) && 'text-red-800')}>{failed || label}</span>
            {!disabled && <button type="button" onClick={() => setScanning(true)} className="relative z-10 inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md text-sm font-semibold text-primary-dark bg-blue-50 border border-blue-200"><Camera className="w-4 h-4" />Scan with camera</button>}
          </div>}
      </div>
      {scanning && <DocumentScanner onCapture={send} onClose={() => setScanning(false)} />}
    </>
  );
};
export default FileUploader;
