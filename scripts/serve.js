// Local development server: serves /public and the same API as the Vercel functions in /api.
// Production on Vercel does NOT use this file (static files come from public/, the API from api/).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, mailReady, PUBLIC_DIR } from '../lib/config.js';
import { getDb } from '../lib/db.js';
import { retryPendingEmails } from '../lib/mailer.js';
import { handleDemo, handleHealth, handleRetry, handleSeo, SEO_FILES, SEC_HEADERS, clientIp } from '../lib/handlers.js';

const send = (res, { status, body, type = 'text/plain; charset=utf-8', headers = {} }, method = 'GET') => {
  res.writeHead(status, { 'Content-Type': type, ...SEC_HEADERS, ...headers });
  res.end(method === 'HEAD' ? undefined : (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)));
};
const readBody = req => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > 16 * 1024) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };
const ALIASES = { '/favicon.ico': '/assets/mark.svg', '/favicon.png': '/assets/mark.svg' }; // same as vercel.json rewrites

function serveStatic(req, res, pathname) {
  let rel = ALIASES[pathname] || decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, { status: 403, body: 'Forbidden' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, { status: 404, body: 'Not found' });
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', ...SEC_HEADERS });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    const base = { method: req.method, headers: req.headers, ip: clientIp(req.headers, req.socket.remoteAddress) };
    if (pathname === '/api/demo') {
      if (req.method !== 'POST') return send(res, await handleDemo(base));
      let body; try { body = await readBody(req); } catch { return send(res, { status: 400, body: { ok: false, error: 'Invalid request.' }, type: 'application/json; charset=utf-8' }); }
      return send(res, await handleDemo({ ...base, body }));
    }
    if (pathname === '/api/health') return send(res, handleHealth());
    if (pathname === '/api/cron/retry-emails') return send(res, await handleRetry(base));
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, { status: 405, body: 'Method not allowed' });
    const seoName = pathname.slice(1);
    if (Object.hasOwn(SEO_FILES, seoName)) return send(res, handleSeo(seoName, req.headers), req.method);
    serveStatic(req, res, pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, { status: 500, body: { ok: false, error: 'Server error.' }, type: 'application/json; charset=utf-8' });
  }
});

server.listen(cfg.port, cfg.host, async () => {
  console.log(`Narcissus running at http://${cfg.host}:${cfg.port}`);
  try { console.log(`[db] using ${(await getDb()).kind}${cfg.databaseUrl ? '' : ` (${path.join(cfg.dataDir, 'leads.db')})`}`); }
  catch (e) { console.error(`[db] ${e.message}`); }
  console.log(mailReady() ? '[mail] SMTP configured — leads will be emailed.' : '[mail] SMTP NOT configured — leads are saved and emailed once SMTP_PASS is set.');
  // Locally a long-running process exists, so retry unsent emails every 5 minutes (Vercel uses the daily cron instead).
  const retry = () => retryPendingEmails().catch(e => console.error(`[mail] retry failed: ${e.message}`));
  retry();
  setInterval(retry, 5 * 60 * 1000).unref();
});
