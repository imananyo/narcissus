// Narcissus web server: serves /public and handles demo bookings.
// Owner contact details live ONLY in .env — they are never sent to the browser,
// except the WhatsApp link, which is returned only after a booking is saved.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import nodemailer from 'nodemailer';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* env may come from the host instead */ }

const cfg = {
  port: +(process.env.PORT || 4410),
  host: process.env.HOST || '127.0.0.1',
  leadTo: process.env.LEAD_TO_EMAIL || '',
  whatsapp: (process.env.OWNER_WHATSAPP || '').replace(/\D/g, ''),
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: +(process.env.SMTP_PORT || 465),
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: (process.env.SMTP_PASS || '').replace(/\s/g, ''),
  trustProxy: process.env.TRUST_PROXY === '1',
  siteUrl: (process.env.SITE_URL || '').replace(/\/+$/, ''),
  dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
};
const PUBLIC = path.join(ROOT, 'public');
fs.mkdirSync(cfg.dataDir, { recursive: true });

/* ---------- Storage ---------- */
const db = new DatabaseSync(path.join(cfg.dataDir, 'leads.db'));
db.exec(`CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT, email TEXT, company TEXT, interest TEXT,
  phone TEXT, contact_pref TEXT, message TEXT, ip TEXT, user_agent TEXT,
  email_status TEXT NOT NULL DEFAULT 'pending', email_error TEXT, emailed_at TEXT, attempts INTEGER NOT NULL DEFAULT 0)`);
const insertLead = db.prepare(`INSERT INTO leads (id, created_at, name, email, company, interest, phone, contact_pref, message, ip, user_agent)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const markSent = db.prepare(`UPDATE leads SET email_status='sent', emailed_at=?, email_error=NULL, attempts=attempts+1 WHERE id=?`);
const markFailed = db.prepare(`UPDATE leads SET email_status=?, email_error=?, attempts=attempts+1 WHERE id=?`);
const pendingLeads = db.prepare(`SELECT * FROM leads WHERE email_status IN ('pending','failed') AND attempts < 10 ORDER BY created_at LIMIT 20`);

/* ---------- Email ---------- */
const mailReady = () => Boolean(cfg.leadTo && cfg.smtpUser && cfg.smtpPass);
const transport = mailReady() ? nodemailer.createTransport({
  host: cfg.smtpHost, port: cfg.smtpPort, secure: cfg.smtpPort === 465,
  auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
}) : null;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').slice(0, 120);

async function emailLead(lead) {
  if (!transport) { markFailed.run('pending', 'SMTP not configured', lead.id); return false; }
  const waLead = lead.phone ? `https://wa.me/${lead.phone.replace(/\D/g, '')}` : '';
  const rows = [['Name', lead.name], ['Work email', lead.email], ['Company', lead.company], ['Interest', lead.interest],
    ['Phone / WhatsApp', lead.phone || '—'], ['Preferred contact', lead.contact_pref], ['Message', lead.message || '—'],
    ['Received', new Date(lead.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'], ['Lead ID', lead.id]];
  try {
    await transport.sendMail({
      from: { name: 'Narcissus website', address: cfg.smtpUser },
      to: cfg.leadTo,
      replyTo: { name: oneLine(lead.name), address: lead.email },
      subject: `New demo request — ${oneLine(lead.company)} (${oneLine(lead.interest)})`,
      text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') + (waLead ? `\n\nWhatsApp the lead: ${waLead}` : '') + '\n\nReply to this email to answer the lead directly.',
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#22251f">
        <h2 style="margin:0 0 12px;color:#1f6f5c">New demo request</h2>
        <table cellpadding="6" style="border-collapse:collapse">${rows.map(([k, v]) =>
          `<tr><td style="color:#68685b;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join('')}</table>
        ${waLead ? `<p><a href="${esc(waLead)}" style="background:#1f6f5c;color:#fff;padding:10px 16px;text-decoration:none;display:inline-block">Message lead on WhatsApp</a></p>` : ''}
        <p style="color:#68685b">Reply to this email to answer the lead directly.</p></div>`,
    });
    markSent.run(new Date().toISOString(), lead.id);
    return true;
  } catch (err) {
    console.error(`[mail] lead ${lead.id} failed: ${err.message}`);
    markFailed.run('failed', String(err.message).slice(0, 300), lead.id);
    return false;
  }
}
async function retryPending() { if (!transport) return; for (const l of pendingLeads.all()) await emailLead(l); }
setInterval(retryPending, 5 * 60 * 1000).unref();

/* ---------- Helpers ---------- */
const hits = new Map(); // ip -> [timestamps]
function rateLimited(ip, max = 5, windowMs = 60 * 60 * 1000) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(ip, arr); return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.every(t => now - t > 3600e3)) hits.delete(k); }, 600e3).unref();

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'",
};
const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, ...SEC_HEADERS, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const clientIp = req => (cfg.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
const readJson = req => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > 16 * 1024) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad_json')); } });
  req.on('error', reject);
});

const INTERESTS = ['AI agents', 'Generative AI apps', 'RAG / enterprise search', 'Evaluation & guardrails', 'Not sure yet'];
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,200}\.[^@\s]{2,24}$/;

async function handleDemo(req, res) {
  const ip = clientIp(req);
  if (!String(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, { ok: false, error: 'Unsupported content type.' });
  let b; try { b = await readJson(req); } catch { return send(res, 400, { ok: false, error: 'Invalid request.' }); }
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const lead = {
    name: str(b.name, 120), email: str(b.email, 200).toLowerCase(), company: str(b.company, 160),
    interest: INTERESTS.includes(b.interest) ? b.interest : 'Not sure yet',
    phone: str(b.phone, 24).replace(/[^\d+\s-]/g, ''), contact_pref: b.contactPref === 'whatsapp' ? 'WhatsApp' : 'Email',
    message: str(b.msg, 3000),
  };
  // Bot checks: hidden honeypot field, and a form filled in under 2 seconds.
  if (b.website || (Number(b.elapsed) > 0 && Number(b.elapsed) < 2000)) return send(res, 200, { ok: true });
  const errors = {};
  if (lead.name.length < 2) errors.name = 'Please enter your name.';
  if (!EMAIL_RE.test(lead.email)) errors.email = 'Please enter a valid work email.';
  if (lead.company.length < 2) errors.company = 'Please enter your company.';
  if (lead.contact_pref === 'WhatsApp' && lead.phone.replace(/\D/g, '').length < 8) errors.phone = 'Add a WhatsApp number with country code.';
  if (Object.keys(errors).length) return send(res, 422, { ok: false, errors });
  if (rateLimited(ip)) return send(res, 429, { ok: false, error: 'Too many requests. Please try again later.' });

  const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...lead };
  insertLead.run(row.id, row.created_at, row.name, row.email, row.company, row.interest, row.phone, row.contact_pref, row.message, ip, str(req.headers['user-agent'], 300));
  console.log(`[lead] ${row.id} ${row.company} (${row.interest})`);
  emailLead(row); // fire-and-forget; failures are retried every 5 minutes

  const out = { ok: true };
  if (cfg.whatsapp) {
    const text = `Hi Narcissus team, I just booked a demo. I'm ${lead.name} from ${lead.company}, interested in ${lead.interest}.`;
    out.whatsapp = `https://wa.me/${cfg.whatsapp}?text=${encodeURIComponent(text)}`;
  }
  send(res, 200, out, undefined, { 'Cache-Control': 'no-store' });
}

/* ---------- Static files ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };

// robots.txt, sitemap.xml and llms.txt need absolute URLs: fill them from SITE_URL (or the request's host).
const TEMPLATED = new Set(['/robots.txt', '/sitemap.xml', '/llms.txt']);
function siteBase(req) {
  if (cfg.siteUrl) return cfg.siteUrl;
  const proto = cfg.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${String(req.headers.host || `${cfg.host}:${cfg.port}`).replace(/[^\w.:-]/g, '')}`;
}
function serveTemplated(req, res, rel) {
  const file = path.join(PUBLIC, rel);
  fs.readFile(file, 'utf8', (err, text) => {
    if (err) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    const lastmod = fs.statSync(path.join(PUBLIC, 'index.html')).mtime.toISOString().slice(0, 10);
    const body = text.replaceAll('{{SITE_URL}}', siteBase(req)).replaceAll('{{LASTMOD}}', lastmod);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)], 'Cache-Control': 'public, max-age=3600', ...SEC_HEADERS });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname); if (rel.endsWith('/')) rel += 'index.html';
  if (TEMPLATED.has(rel)) return serveTemplated(req, res, rel);
  const file = path.resolve(PUBLIC, '.' + rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', ...SEC_HEADERS });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/api/demo') return req.method === 'POST' ? handleDemo(req, res) : send(res, 405, { ok: false });
    if (pathname === '/api/health') return send(res, 200, { ok: true, mail: mailReady() ? 'configured' : 'not configured' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
    serveStatic(req, res, pathname);
  } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { ok: false, error: 'Server error.' }); }
});
server.listen(cfg.port, cfg.host, () => {
  console.log(`Narcissus running at http://${cfg.host}:${cfg.port}`);
  console.log(mailReady() ? '[mail] SMTP configured — leads will be emailed.' : '[mail] SMTP NOT configured — leads are saved to data/leads.db and emailed once SMTP_PASS is set.');
  retryPending();
});
