// Lead storage with two interchangeable adapters:
//   - PostgreSQL when DATABASE_URL (or POSTGRES_URL) is set — required on Vercel, whose filesystem is read-only.
//   - SQLite (Node's built-in node:sqlite) in ./data for local development.
// Both expose the same async API, so the request handlers never know which one is in use.
import fs from 'node:fs';
import path from 'node:path';
import { cfg, IS_VERCEL } from './config.js';

export class ConfigError extends Error {}

// A lead stuck in 'sending' longer than this is assumed to have crashed mid-send and may be retried.
const STALE_SENDING_MINUTES = 10;
const MAX_ATTEMPTS = 10;

const COLUMNS = 'id, created_at, name, email, company, interest, phone, contact_pref, message, ip, user_agent';

/* ---------------- PostgreSQL ---------------- */
async function createPostgres(url) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
  pool.on('error', e => console.error(`[db] idle client error: ${e.message}`));
  await pool.query(`CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL, name TEXT, email TEXT, company TEXT, interest TEXT,
    phone TEXT, contact_pref TEXT, message TEXT, ip TEXT, user_agent TEXT,
    email_status TEXT NOT NULL DEFAULT 'pending', email_error TEXT, emailed_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0, sending_since TIMESTAMPTZ)`);
  await pool.query('CREATE INDEX IF NOT EXISTS leads_ip_created ON leads (ip, created_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS leads_email_status ON leads (email_status)');
  const toLead = r => r && { ...r, created_at: new Date(r.created_at).toISOString() };
  return {
    kind: 'postgres',
    async insertLead(l) {
      await pool.query(`INSERT INTO leads (${COLUMNS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [l.id, l.created_at, l.name, l.email, l.company, l.interest, l.phone, l.contact_pref, l.message, l.ip, l.user_agent]);
    },
    async countRecentFromIp(ip, sinceIso) {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM leads WHERE ip = $1 AND created_at > $2', [ip, sinceIso]);
      return rows[0].n;
    },
    // Atomically take ownership of a lead for sending; returns the lead, or null if another worker has it / it was sent.
    async claimForSending(id) {
      const { rows } = await pool.query(`UPDATE leads SET email_status = 'sending', sending_since = now()
        WHERE id = $1 AND attempts < $2 AND (email_status IN ('pending','failed')
          OR (email_status = 'sending' AND sending_since < now() - make_interval(mins => $3)))
        RETURNING *`, [id, MAX_ATTEMPTS, STALE_SENDING_MINUTES]);
      return toLead(rows[0]) || null;
    },
    async markSent(id) {
      await pool.query(`UPDATE leads SET email_status='sent', emailed_at=now(), email_error=NULL, sending_since=NULL, attempts=attempts+1 WHERE id=$1`, [id]);
    },
    async markFailed(id, status, error) {
      await pool.query(`UPDATE leads SET email_status=$2, email_error=$3, sending_since=NULL, attempts=attempts+1 WHERE id=$1`, [id, status, String(error).slice(0, 300)]);
    },
    async noteError(id, error) {
      await pool.query(`UPDATE leads SET email_error=$2 WHERE id=$1 AND email_status <> 'sent'`, [id, String(error).slice(0, 300)]);
    },
    async listRetryableIds(limit = 20) {
      const { rows } = await pool.query(`SELECT id FROM leads WHERE attempts < $1 AND (email_status IN ('pending','failed')
          OR (email_status = 'sending' AND sending_since < now() - make_interval(mins => $2)))
        ORDER BY created_at LIMIT $3`, [MAX_ATTEMPTS, STALE_SENDING_MINUTES, limit]);
      return rows.map(r => r.id);
    },
    async ping() { await pool.query('SELECT 1'); },
    async close() { await pool.end(); },
  };
}

/* ---------------- SQLite (local) ---------------- */
async function createSqlite(dir) {
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'leads.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT, email TEXT, company TEXT, interest TEXT,
    phone TEXT, contact_pref TEXT, message TEXT, ip TEXT, user_agent TEXT,
    email_status TEXT NOT NULL DEFAULT 'pending', email_error TEXT, emailed_at TEXT, attempts INTEGER NOT NULL DEFAULT 0)`);
  // Upgrade databases created by the earlier version of the site (no sending_since column).
  const cols = db.prepare('PRAGMA table_info(leads)').all().map(c => c.name);
  if (!cols.includes('sending_since')) db.exec('ALTER TABLE leads ADD COLUMN sending_since TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS leads_ip_created ON leads (ip, created_at)');

  const staleIso = () => new Date(Date.now() - STALE_SENDING_MINUTES * 60_000).toISOString();
  const retryable = `attempts < ? AND (email_status IN ('pending','failed') OR (email_status = 'sending' AND sending_since < ?))`;
  const plain = r => r && Object.fromEntries(Object.entries(r));
  return {
    kind: 'sqlite',
    async insertLead(l) {
      db.prepare(`INSERT INTO leads (${COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(l.id, l.created_at, l.name, l.email, l.company, l.interest, l.phone, l.contact_pref, l.message, l.ip, l.user_agent);
    },
    async countRecentFromIp(ip, sinceIso) {
      return db.prepare('SELECT COUNT(*) AS n FROM leads WHERE ip = ? AND created_at > ?').get(ip, sinceIso).n;
    },
    async claimForSending(id) {
      const r = db.prepare(`UPDATE leads SET email_status='sending', sending_since=? WHERE id=? AND ${retryable}`)
        .run(new Date().toISOString(), id, MAX_ATTEMPTS, staleIso());
      return r.changes ? plain(db.prepare('SELECT * FROM leads WHERE id=?').get(id)) : null;
    },
    async markSent(id) {
      db.prepare(`UPDATE leads SET email_status='sent', emailed_at=?, email_error=NULL, sending_since=NULL, attempts=attempts+1 WHERE id=?`).run(new Date().toISOString(), id);
    },
    async markFailed(id, status, error) {
      db.prepare(`UPDATE leads SET email_status=?, email_error=?, sending_since=NULL, attempts=attempts+1 WHERE id=?`).run(status, String(error).slice(0, 300), id);
    },
    async noteError(id, error) {
      db.prepare(`UPDATE leads SET email_error=? WHERE id=? AND email_status <> 'sent'`).run(String(error).slice(0, 300), id);
    },
    async listRetryableIds(limit = 20) {
      return db.prepare(`SELECT id FROM leads WHERE ${retryable} ORDER BY created_at LIMIT ?`).all(MAX_ATTEMPTS, staleIso(), limit).map(r => r.id);
    },
    async ping() { db.prepare('SELECT 1').get(); },
    async close() { db.close(); },
  };
}

/* ---------------- selection ---------------- */
let dbPromise = null;
export function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      if (cfg.databaseUrl) return createPostgres(cfg.databaseUrl);
      if (IS_VERCEL) throw new ConfigError('DATABASE_URL is not set. On Vercel, leads must be stored in PostgreSQL: add a Postgres database (e.g. Neon from the Vercel Marketplace) and set DATABASE_URL.');
      return createSqlite(cfg.dataDir);
    })().catch(e => { dbPromise = null; throw e; }); // allow a later request to retry after a transient failure
  }
  return dbPromise;
}

// For tests: drop the cached connection so a new configuration takes effect.
export async function resetDb() {
  if (dbPromise) { try { (await dbPromise).close(); } catch { /* ignore */ } }
  dbPromise = null;
}
