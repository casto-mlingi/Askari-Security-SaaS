import { getApiBase, session } from './api';
import { shrinkPhoto } from '../utils/images';

const MAX = 10 * 1024 * 1024;

const send = (file: File, onProgress?: (percent: number) => void) => new Promise<string>((resolve, reject) => {
  const x = new XMLHttpRequest();
  x.open('POST', `${getApiBase()}/upload`);
  x.setRequestHeader('Authorization', `Bearer ${session.token()}`);
  x.timeout = 120000;
  x.upload.onprogress = e => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
  x.onload = () => {
    let out: any = null;
    try { out = JSON.parse(x.responseText); } catch { }
    if (x.status < 300 && out?.key) resolve(out.key);
    else reject(Object.assign(new Error(out?.message || 'The file was not uploaded. Try again.'), { final: x.status >= 400 && x.status < 500 }));
  };
  x.onerror = x.ontimeout = () => reject(new Error('The connection dropped. Try again.'));
  const form = new FormData();
  form.append('file', file);
  x.send(form);
});

/** Shrinks photos, uploads, and tries once more if the connection drops. Gives back the stored file name. */
export async function uploadToAmini(original: File, onProgress?: (percent: number) => void): Promise<string> {
  const file = await shrinkPhoto(original);
  if (file.size > MAX) throw new Error('That file is larger than 10 MB. Choose a smaller one.');
  try { return await send(file, onProgress); }
  catch (e: any) { if (e?.final) throw e; await new Promise(r => setTimeout(r, 1200)); return send(file, onProgress); }
}
