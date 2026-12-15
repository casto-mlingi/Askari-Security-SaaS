import pg from 'pg';

// DATE columns stay "YYYY-MM-DD". As JavaScript dates they shift by a day across time zones,
// which is why saved roster shifts used to disappear after a refresh.
pg.types.setTypeParser(1082, v => v);
pg.types.setTypeParser(1700, v => (v === null ? null : Number(v)));

const ssl = String(process.env.PGSSL || '').toLowerCase() === 'require' ? { rejectUnauthorized: false } : undefined;
export const pool = new pg.Pool({
  ...(process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
      host: process.env.PGHOST || 'localhost', port: Number(process.env.PGPORT) || 5432,
      user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD || '', database: process.env.PGDATABASE || 'amini_db',
    }),
  ssl, max: Number(process.env.PGPOOL_MAX) || 15, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000,
});
pool.on('error', e => console.error('[db] idle connection error:', e.message));

export const q = (sql, params) => pool.query(sql, params).then(r => r.rows);
export const one = (sql, params) => q(sql, params).then(r => r[0] || null);

/** Runs fn inside a transaction. fn gets the same helpers, bound to that transaction. */
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tq = (sql, params) => client.query(sql, params).then(r => r.rows);
    const out = await fn({ q: tq, one: (s, p) => tq(s, p).then(r => r[0] || null) });
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => { });
    throw e;
  } finally {
    client.release();
  }
}

export class HttpError extends Error {
  constructor(status, message, code = 'error') { super(message); this.status = status; this.code = code; }
}
export const fail = (status, message, code) => { throw new HttpError(status, message, code); };
export const isUuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
export const uuidOrNull = s => (isUuid(s) ? s : null);
export const text = (v, max = 5000) => { const s = v == null ? '' : String(v).trim(); return s ? s.slice(0, max) : null; };
export const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : null);

/** Wraps a route so every error reaches one place. */
export const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).then(out => { if (out !== undefined && !res.headersSent) res.json(out); }).catch(next);
