// Request handlers shared by the local server (scripts/serve.js) and the Vercel functions (api/).
// Each takes a small, framework-neutral request object and returns { status, body, type?, headers? }.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg, mailReady, IS_VERCEL, PUBLIC_DIR, TEMPLATES_DIR } from './config.js';
import { getDb, ConfigError } from './db.js';
import { sendLeadEmail, retryPendingEmails } from './mailer.js';

export const CSP = "default-src 'self'; style-src 'self' https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'";
export const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CSP,
};

const JSON_TYPE = 'application/json; charset=utf-8';
const json = (status, body, headers = {}) => ({ status, body, type: JSON_TYPE, headers });

const INTERESTS = ['AI agents', 'Generative AI apps', 'RAG / enterprise search', 'Evaluation & guardrails', 'Not sure yet'];
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,200}\.[^@\s]{2,24}$/;
const MAX_BODY = 16 * 1024;
const RATE_MAX = 5, RATE_WINDOW_MS = 60 * 60 * 1000;
const EMAIL_WAIT_MS = 9_000; // wait for the notification before replying (serverless functions stop after the response)

export function clientIp(headers, socketIp = '') {
  if (cfg.trustProxy) {
    const fwd = String(headers['x-forwarded-for'] || '').split(',')[0].trim() || String(headers['x-real-ip'] || '').trim();
    if (fwd) return fwd;
  }
  return socketIp || '';
}

/** POST /api/demo — req: { method, headers, body (object | string | Buffer | undefined), ip } */
export async function handleDemo(req) {
  if (req.method !== 'POST') return json(405, { ok: false });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return json(415, { ok: false, error: 'Unsupported content type.' });
  if (+(req.headers['content-length'] || 0) > MAX_BODY) return json(400, { ok: false, error: 'Invalid request.' });

  let b = req.body;
  try {
    if (Buffer.isBuffer(b)) b = b.toString('utf8');
    if (typeof b === 'string') { if (b.length > MAX_BODY) throw new Error('too_large'); b = JSON.parse(b || '{}'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('bad_json');
  } catch { return json(400, { ok: false, error: 'Invalid request.' }); }

  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const lead = {
    name: str(b.name, 120), email: str(b.email, 200).toLowerCase(), company: str(b.company, 160),
    interest: INTERESTS.includes(b.interest) ? b.interest : 'Not sure yet',
    phone: str(b.phone, 24).replace(/[^\d+\s-]/g, ''), contact_pref: b.contactPref === 'whatsapp' ? 'WhatsApp' : 'Email',
    message: str(b.msg, 3000),
  };
  // Bot checks: hidden honeypot field, and a form filled in under 2 seconds.
  if (b.website || (Number(b.elapsed) > 0 && Number(b.elapsed) < 2000)) return json(200, { ok: true });
  const errors = {};
  if (lead.name.length < 2) errors.name = 'Please enter your name.';
  if (!EMAIL_RE.test(lead.email)) errors.email = 'Please enter a valid work email.';
  if (lead.company.length < 2) errors.company = 'Please enter your company.';
  if (lead.contact_pref === 'WhatsApp' && lead.phone.replace(/\D/g, '').length < 8) errors.phone = 'Add a WhatsApp number with country code.';
  if (Object.keys(errors).length) return json(422, { ok: false, errors });

  const ip = req.ip || '';
  const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...lead, ip, user_agent: str(req.headers['user-agent'], 300) };
  try {
    const db = await getDb();
    // Rate limit: 5 bookings per IP per hour, counted in the database so it holds across serverless instances.
    if (ip && await db.countRecentFromIp(ip, new Date(Date.now() - RATE_WINDOW_MS).toISOString()) >= RATE_MAX) {
      return json(429, { ok: false, error: 'Too many requests. Please try again later.' });
    }
    await db.insertLead(row);
  } catch (e) {
    console.error(e instanceof ConfigError ? `[config] ${e.message}` : `[db] could not save lead: ${e.message}`);
    return json(503, { ok: false, error: 'Booking is temporarily unavailable. Please email us directly.' });
  }
  console.log(`[lead] ${row.id} ${row.company} (${row.interest})`);

  // The lead is safely stored. Try the email now; anything that fails or times out is retried later.
  const timer = new Promise(r => setTimeout(() => r('timeout'), EMAIL_WAIT_MS).unref?.());
  const mailResult = await Promise.race([sendLeadEmail(row.id).catch(e => { console.error(`[mail] ${e.message}`); return 'failed'; }), timer]);
  if (mailResult === 'timeout') console.warn(`[mail] lead ${row.id}: still sending after ${EMAIL_WAIT_MS} ms; the scheduled retry will finish it if needed`);

  const out = { ok: true };
  if (cfg.whatsapp) {
    const text = `Hi Narcissus team, I just booked a demo. I'm ${lead.name} from ${lead.company}, interested in ${lead.interest}.`;
    out.whatsapp = `https://wa.me/${cfg.whatsapp}?text=${encodeURIComponent(text)}`;
  }
  return json(200, out, { 'Cache-Control': 'no-store' });
}

/** GET /api/health */
export function handleHealth() {
  return json(200, { ok: true, mail: mailReady() ? 'configured' : 'not configured' }, { 'Cache-Control': 'no-store' });
}

/** GET /api/cron/retry-emails — protected by CRON_SECRET (Vercel Cron sends it as "Authorization: Bearer <secret>"). */
export async function handleRetry(req) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(405, { ok: false });
  if (!cfg.cronSecret) return json(503, { ok: false, error: 'CRON_SECRET is not configured.' });
  const given = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${cfg.cronSecret}`);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return json(401, { ok: false, error: 'Unauthorized.' });
  try {
    const result = await retryPendingEmails();
    console.log(`[cron] retry-emails ${JSON.stringify(result)}`);
    return json(200, { ok: true, ...result }, { 'Cache-Control': 'no-store' });
  } catch (e) {
    console.error(`[cron] retry-emails failed: ${e.message}`);
    return json(500, { ok: false, error: 'Retry failed.' });
  }
}

/* ---------- robots.txt / sitemap.xml / llms.txt (need absolute URLs) ---------- */
export const SEO_FILES = { 'robots.txt': 'text/plain; charset=utf-8', 'sitemap.xml': 'application/xml; charset=utf-8', 'llms.txt': 'text/plain; charset=utf-8' };

export function siteBase(headers) {
  if (cfg.siteUrl) return cfg.siteUrl;
  const host = String((cfg.trustProxy && headers['x-forwarded-host']) || headers.host || `${cfg.host}:${cfg.port}`).replace(/[^\w.:-]/g, '');
  const proto = IS_VERCEL || (cfg.trustProxy && headers['x-forwarded-proto'] === 'https') ? 'https' : 'http';
  return `${proto}://${host}`;
}

export function handleSeo(name, headers) {
  if (!Object.hasOwn(SEO_FILES, name)) return { status: 404, body: 'Not found', type: 'text/plain; charset=utf-8' };
  const file = path.join(TEMPLATES_DIR, name);
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return { status: 404, body: 'Not found', type: 'text/plain; charset=utf-8' }; }
  let mtime; try { mtime = fs.statSync(path.join(PUBLIC_DIR, 'index.html')).mtime; } catch { mtime = fs.statSync(file).mtime; }
  const body = text.replaceAll('{{SITE_URL}}', siteBase(headers)).replaceAll('{{LASTMOD}}', mtime.toISOString().slice(0, 10));
  return { status: 200, body, type: SEO_FILES[name], headers: { 'Cache-Control': 'public, max-age=3600' } };
}
