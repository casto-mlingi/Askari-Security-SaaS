import { ApiResponse } from '../types';

const ORIGIN = String(import.meta.env.VITE_API_URL || 'https://api.amini.co.tz').replace(/\/+$/, '');
const BASE = `${ORIGIN}/api`;
export const getApiBase = () => BASE;

const TOKEN = 'amini_auth_token', FILES = 'amini_file_token';
const read = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const write = (k: string, v?: string | null) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { } };

export const session = {
  token: () => read(TOKEN),
  fileToken: () => read(FILES),
  save(s: { token?: string; file_token?: string }) { if (s.token) write(TOKEN, s.token); if (s.file_token) write(FILES, s.file_token); },
  clear() { [TOKEN, FILES, 'token', 'amini_user'].forEach(k => write(k, null)); try { sessionStorage.clear(); } catch { } },
};

const path = (p: string) => `${BASE}${('/' + p).replace(/^\/+/, '/').replace(/^\/api(?=\/)/, '')}`;

let refreshing: Promise<boolean> | null = null;
/** Swaps an ending session for a new one. Many requests can fail at once, but only one asks. */
function refresh() {
  refreshing ||= (async () => {
    try {
      const res = await fetch(path('/auth/refresh'), { method: 'POST', headers: { Authorization: `Bearer ${session.token()}` } });
      if (res.ok) { session.save(await res.json()); return true; }
    } catch { return false; }
    session.clear();
    window.dispatchEvent(new Event('amini:session-ended'));
    return false;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function request<T>(method: string, p: string, body?: unknown, signal?: AbortSignal, retried = false): Promise<ApiResponse<T>> {
  const token = session.token();
  let res: Response;
  try {
    res = await fetch(path(p), { method, signal, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e: any) {
    return { error: e?.name === 'AbortError' ? 'Request canceled' : 'No connection to the server. Check your internet and try again.', code: 'network' };
  }
  const out: any = await res.json().catch(() => null);
  if (res.ok) return out === null ? { error: 'The server sent an answer we could not read.' } : { data: out };
  if (res.status === 401 && token && !retried && !p.includes('/auth/')) { if (await refresh()) return request<T>(method, p, body, signal, true); }
  return { error: out?.message || out?.error || 'The server could not do that.', code: out?.error, status: res.status };
}

export const api = {
  get: <T = any>(p: string, o?: { signal?: AbortSignal }) => request<T>('GET', p, undefined, o?.signal),
  post: <T = any>(p: string, body: unknown = {}, o?: { signal?: AbortSignal }) => request<T>('POST', p, body, o?.signal),
  put: <T = any>(p: string, body: unknown = {}) => request<T>('PUT', p, body),
  patch: <T = any>(p: string, body: unknown = {}) => request<T>('PATCH', p, body),
  delete: <T = any>(p: string) => request<T>('DELETE', p),
};

/** Files need a pass that lasts a day. Fetch a new one when the app opens. */
export async function renewFileToken() {
  if (!session.token()) return;
  const r = await api.post<{ file_token: string }>('/auth/file-token');
  if (r.data) session.save(r.data);
}

/** The address of an uploaded file, from its name or from an older full link. */
export function fileUrl(stored?: string | null): string {
  const s = String(stored || '').trim();
  if (!s) return '';
  if (/^(data|blob):/.test(s)) return s;
  const own = /\/uploads\/([^?#]+)/.exec(s);
  if (/^https?:/i.test(s) && !own) return s;
  const name = own ? own[1] : s.replace(/^\/+/, '');
  return `${ORIGIN}/uploads/${name}?t=${encodeURIComponent(session.fileToken())}`;
}
/** Only the file name is kept in the database. */
export const fileName = (stored?: string | null) => String(stored || '').replace(/[?#].*$/, '').split('/').pop() || '';
