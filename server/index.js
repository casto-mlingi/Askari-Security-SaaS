import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import './env.js';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import multer from 'multer';
import { HttpError, fail, one, route } from './db.js';
import { ensureSchema } from './schema.js';
import { auth, loadSecret, requireAuth, requireFileAccess } from './auth.js';
import { guards, releaseStaleInterviews } from './guards.js';
import { company } from './company.js';
import { field } from './field.js';
import { inventory } from './inventory.js';
import { ai } from './ai.js';
import { control } from './control.js';
import { ussd } from './ussd.js';
import { finance } from './finance.js';
import { sync, watchChanges } from './sync.js';
import { rules } from './rules.js';
import { buttons, patrol, startPatrolClock } from './patrol.js';
import { portal } from './portal.js';
import { sendMail } from './mail.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Production keeps uploads on the Coolify volume at /app/uploads.
const UPLOADS = process.env.UPLOADS_DIR || (process.env.NODE_ENV === 'production' ? '/app/uploads' : path.resolve(here, '..', 'uploads'));
const PUBLIC_URL = (process.env.PUBLIC_BASE_URL || 'https://api.amini.co.tz').replace(/\/+$/, '');
try { fs.mkdirSync(UPLOADS, { recursive: true }); fs.accessSync(UPLOADS, fs.constants.W_OK); } catch (e) { console.error(`[uploads] cannot write to ${UPLOADS}: ${e.message}`); }

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(compression());

// The site itself, plus anything listed in ALLOWED_ORIGINS (comma separated).
const origins = new Set(['https://amini.co.tz', 'https://www.amini.co.tz', 'http://amini.co.tz', 'http://www.amini.co.tz', 'http://45.88.188.129', 'https://45.88.188.129', 'http://45.88.188.129:3000', 'http://45.88.188.129:5173', ...String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
app.use(cors({ origin: (o, cb) => cb(null, !o || origins.has(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)), maxAge: 86400 }));
app.use((_req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });

// A file never changes once uploaded, so a browser only downloads it once.
const files = express.static(UPLOADS, { immutable: true, maxAge: '365d', dotfiles: 'deny', index: false, setHeaders: res => res.set({ 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'", 'Cross-Origin-Resource-Policy': 'cross-origin' }) });
const missing = (_req, res) => res.status(404).type('text').send('File not found.');
app.use(['/uploads', '/api/uploads'], requireFileAccess, files, missing);

app.use(express.json({ limit: '2mb' }));
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'private, no-cache'); next(); });

app.get('/api/health', route(async () => { const t = Date.now(); await one('SELECT 1 AS ok'); return { status: 'ok', latency: Date.now() - t }; }));

const TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif', 'application/pdf': '.pdf' };
const upload = multer({
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, f, cb) => cb(TYPES[f.mimetype] ? null : new HttpError(415, 'Only photos and PDF files can be uploaded.'), !!TYPES[f.mimetype]),
  storage: multer.diskStorage({
    destination: UPLOADS,
    // Always a new, unguessable name: nobody can overwrite or guess someone else's papers.
    filename: (_req, f, cb) => cb(null, `${Date.now()}_${crypto.randomBytes(9).toString('hex')}${TYPES[f.mimetype]}`),
  }),
}).single('file');
app.post('/api/upload', requireAuth, upload, route(async req => {
  if (!req.file) fail(400, 'Choose a file.');
  // Check what the file really is, not what it claims to be.
  const fd = await fs.promises.open(req.file.path); const head = Buffer.alloc(12); await fd.read(head, 0, 12, 0); await fd.close();
  const hex = head.toString('hex'), a = head.toString('latin1');
  if (!(hex.startsWith('ffd8ff') || hex.startsWith('89504e47') || a.startsWith('GIF8') || a.startsWith('%PDF') || (a.startsWith('RIFF') && a.slice(8) === 'WEBP') || a.slice(4, 8) === 'ftyp')) {
    await fs.promises.unlink(req.file.path).catch(() => { });
    fail(415, 'Only photos and PDF files can be uploaded.');
  }
  return { key: req.file.filename, url: `${PUBLIC_URL}/uploads/${req.file.filename}` };
}));

app.use('/api', watchChanges, ussd, buttons, auth, ai, patrol, guards, company, field, control, inventory, portal, finance, rules, sync);

app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'Not found.' }));
app.use((err, req, res, _next) => {
  let status = err.status || 500, message = err.message, code = err.code;
  if (err instanceof multer.MulterError) { status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400; message = status === 413 ? 'That file is larger than 10 MB.' : 'The upload did not work. Try again.'; }
  else if (code === '23505') { status = 409; message = 'This record already exists.'; }
  else if (code === '23503') { status = 400; message = 'Something this depends on no longer exists. Refresh and try again.'; }
  else if (code === '22P02' || code === '23502' || code === '23514' || code === '22007' || code === '22008') { status = 400; message = 'Some of the details are not valid.'; }
  if (status >= 500 && !(err instanceof HttpError)) {
    // Never log or email what people typed: it can hold passwords and ID numbers.
    console.error(`[error] ${req.method} ${req.path}:`, err.stack || err.message);
    sendMail(`AMINI server error on ${req.method} ${req.path.replace(/[0-9a-f-]{36}/g, ':id')}`, String(err.message));
    message = 'Something went wrong on the server. Try again in a moment.';
    // Class 42 is about the database's structure, never about a person, so the platform owner may see it.
    if (req.user?.role === 'super_admin' && /^42/.test(String(err.code))) message += ` (Database: ${err.message})`;
  }
  if (!res.headersSent) res.status(status).json({ error: typeof code === 'string' && !/^\d/.test(code) ? code : 'error', message });
});

await ensureSchema();
await loadSecret();
startPatrolClock();
if (!(process.env.MASTER_PASSWORD || process.env.AMINI_ADMIN_PASSWORD)) console.warn('[auth] MASTER_PASSWORD is not set, so admin@amini.co.tz cannot sign in. Staff accounts are not affected.');
await releaseStaleInterviews();
setInterval(releaseStaleInterviews, 10 * 60000).unref();

const port = Number(process.env.PORT) || 3001;
const server = app.listen(port, () => console.log(`AMINI server ready on ${port}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });
