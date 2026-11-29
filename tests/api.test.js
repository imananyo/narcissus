// Run: npm test                         (SQLite in a temp folder)
//      TEST_DATABASE_URL=postgres://... npm test   (same suite against PostgreSQL)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'narcissus-test-'));

// Test configuration — set BEFORE the app modules load (.env never overrides these).
Object.assign(process.env, {
  DATA_DIR: tmp, DATABASE_URL: process.env.TEST_DATABASE_URL || '', POSTGRES_URL: '',
  LEAD_TO_EMAIL: 'owner@example.test', OWNER_WHATSAPP: '91 99999 00000',
  SMTP_USER: 'sender@example.test', SMTP_PASS: 'test-pass', SMTP_HOST: 'smtp.invalid', SMTP_PORT: '465',
  CRON_SECRET: 'test-cron-secret-1234567890', SITE_URL: 'https://narcissus.example', TRUST_PROXY: '0',
});
delete process.env.VERCEL;

const { handleDemo, handleHealth, handleRetry, handleSeo, CSP } = await import('../lib/handlers.js');
const { getDb, resetDb } = await import('../lib/db.js');
const { setTransportForTests, sendLeadEmail, retryPendingEmails } = await import('../lib/mailer.js');
const apiDemo = (await import('../api/demo.js')).default;

const sent = [];
let failMail = false;
setTransportForTests({ async sendMail(m) { if (failMail) throw new Error('SMTP down'); sent.push(m); return { messageId: 'x' }; } });

let ipCounter = 0;
const req = (body, extra = {}) => ({
  method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'test', ...extra.headers },
  body: typeof body === 'string' ? body : JSON.stringify(body), ip: extra.ip || `10.0.0.${++ipCounter}`,
});
const good = (over = {}) => ({ name: 'Asha Rao', email: 'Asha@Example.com', company: 'Acme Ltd', interest: 'RAG / enterprise search',
  phone: '+91 90000 11111', contactPref: 'whatsapp', msg: 'Hello', elapsed: 5000, ...over });

before(async () => {
  const db = await getDb();
  if (db.kind === 'postgres') { const { default: pg } = await import('pg'); const c = new pg.Client(process.env.DATABASE_URL); await c.connect(); await c.query('TRUNCATE leads'); await c.end(); }
  console.log(`# database adapter: ${db.kind}`);
});
after(async () => { await resetDb(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('health keeps its response shape', () => {
  assert.deepEqual(handleHealth().body, { ok: true, mail: 'configured' });
});

test('rejects wrong method, content type, bad JSON and oversized bodies', async () => {
  assert.equal((await handleDemo({ method: 'GET', headers: {} })).status, 405);
  assert.equal((await handleDemo({ method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' })).status, 415);
  assert.equal((await handleDemo(req('{not json'))).status, 400);
  assert.equal((await handleDemo(req('[1,2]'))).status, 400);
  assert.equal((await handleDemo(req(good(), { headers: { 'content-length': '20000' } }))).status, 400);
});

test('validation errors use the same messages as before', async () => {
  const r = await handleDemo(req({ name: 'A', email: 'bad', company: '', contactPref: 'whatsapp', phone: '1' }));
  assert.equal(r.status, 422);
  assert.deepEqual(Object.keys(r.body.errors).sort(), ['company', 'email', 'name', 'phone']);
  assert.equal(r.body.errors.email, 'Please enter a valid work email.');
});

test('bots get a silent ok and nothing is stored or emailed', async () => {
  const before = sent.length;
  assert.deepEqual((await handleDemo(req(good({ website: 'spam' })))).body, { ok: true });
  assert.deepEqual((await handleDemo(req(good({ elapsed: 500 })))).body, { ok: true });
  assert.equal(sent.length, before);
});

test('valid booking: stored, emailed once, WhatsApp link returned', async () => {
  const before = sent.length;
  const r = await handleDemo(req(good()));
  assert.equal(r.status, 200);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  const expectedText = "Hi Narcissus team, I just booked a demo. I'm Asha Rao from Acme Ltd, interested in RAG / enterprise search.";
  assert.deepEqual(r.body, { ok: true, whatsapp: `https://wa.me/919999900000?text=${encodeURIComponent(expectedText)}` });
  assert.equal(sent.length, before + 1);
  const m = sent.at(-1);
  assert.equal(m.to, 'owner@example.test');
  assert.deepEqual(m.replyTo, { name: 'Asha Rao', address: 'asha@example.com' });
  assert.match(m.subject, /^New demo request — Acme Ltd \(RAG \/ enterprise search\)$/);
  assert.match(m.text, /WhatsApp the lead: https:\/\/wa\.me\/919000011111/);
  assert.match(m.html, /Message lead on WhatsApp/);
  assert.doesNotMatch(JSON.stringify(r.body), /owner@example\.test|test-pass/);
});

test('HTML in lead fields is escaped in the email', async () => {
  await handleDemo(req(good({ name: '<b>Eve</b>', company: 'X & <Co>' })));
  const m = sent.at(-1);
  assert.match(m.html, /&lt;b&gt;Eve&lt;\/b&gt;/);
  assert.doesNotMatch(m.html, /<b>Eve<\/b>/);
});

test('failed email keeps the lead, retry sends it exactly once', async () => {
  failMail = true;
  const before = sent.length;
  const r = await handleDemo(req(good({ company: 'RetryCo' })));
  assert.equal(r.status, 200, 'visitor still gets success when email fails');
  failMail = false;
  const first = await retryPendingEmails();
  assert.equal(first.sent, 1);
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1).subject, /RetryCo/);
  const second = await retryPendingEmails();
  assert.equal(second.sent, 0, 'already-sent lead is not emailed again');
});

test('two workers racing on the same lead send one email', async () => {
  failMail = true;
  await handleDemo(req(good({ company: 'RaceCo' })));
  failMail = false;
  const db = await getDb();
  const [id] = await db.listRetryableIds(1);
  const before = sent.length;
  const results = await Promise.all([sendLeadEmail(id), sendLeadEmail(id), sendLeadEmail(id)]);
  assert.equal(results.filter(x => x === 'sent').length, 1);
  assert.equal(sent.length, before + 1);
});

test('rate limit: 5 bookings per IP per hour (stored in the database)', async () => {
  const ip = '203.0.113.7';
  for (let i = 0; i < 5; i++) assert.equal((await handleDemo(req(good({ company: `Rate${i}` }), { ip }))).status, 200);
  const r = await handleDemo(req(good({ company: 'Rate5' }), { ip }));
  assert.equal(r.status, 429);
});

test('retry endpoint requires the cron secret', async () => {
  const call = auth => handleRetry({ method: 'GET', headers: auth ? { authorization: auth } : {} });
  assert.equal((await call()).status, 401);
  assert.equal((await call('Bearer wrong')).status, 401);
  const ok = await call('Bearer test-cron-secret-1234567890');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
});

test('robots.txt, sitemap.xml, llms.txt use SITE_URL and leave no placeholders', () => {
  for (const f of ['robots.txt', 'sitemap.xml', 'llms.txt']) {
    const r = handleSeo(f, { host: 'ignored.example' });
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.body, /\{\{/);
    assert.match(r.body, /https:\/\/narcissus\.example/);
  }
  assert.match(handleSeo('sitemap.xml', {}).body, /<loc>https:\/\/narcissus\.example\/<\/loc>/);
  assert.equal(handleSeo('../.env', {}).status, 404);
});

test('Vercel function wrapper: parses body, handles malformed JSON, sets headers', async () => {
  const mk = (body, throwOnBody) => {
    const r = { method: 'POST', url: '/api/demo', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.9' }, socket: {} };
    Object.defineProperty(r, 'body', { get() { if (throwOnBody) throw new SyntaxError('bad'); return body; } });
    return r;
  };
  const mkRes = () => ({ headers: {}, statusCode: 0, out: '', headersSent: false, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.out = b; this.headersSent = true; } });
  let res = mkRes(); await apiDemo(mk(good({ company: 'VercelCo' })), res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.out).ok, true);
  assert.equal(res.headers['content-security-policy'], CSP);
  res = mkRes(); await apiDemo(mk(undefined, true), res);
  assert.equal(res.statusCode, 400);
});

test('vercel.json static headers match the server CSP', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const csp = v.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.equal(csp, CSP);
  assert.ok(v.crons.some(c => c.path === '/api/cron/retry-emails'));
  for (const fn of Object.keys(v.functions)) assert.ok(fs.existsSync(path.join(ROOT, fn)), `${fn} exists`);
});

test('on Vercel without DATABASE_URL: clear error, 503, no crash, nothing written to disk', () => {
  const script = `
    const { default: demo } = await import('./api/demo.js');
    const { default: health } = await import('./api/health.js');
    const res = () => ({ h:{}, setHeader(k,v){this.h[k]=v}, end(b){this.b=b} });
    const r1 = res(); await health({ method:'GET', url:'/api/health', headers:{}, socket:{} }, r1);
    const r2 = res(); await demo({ method:'POST', url:'/api/demo', headers:{'content-type':'application/json'}, socket:{},
      body:{ name:'Asha', email:'a@b.co', company:'Acme', elapsed:5000 } }, r2);
    console.log(JSON.stringify({ health: r1.statusCode, demo: r2.statusCode, body: JSON.parse(r2.b) }));`;
  const env = { ...process.env, VERCEL: '1', DATABASE_URL: '', POSTGRES_URL: '', DATA_DIR: path.join(tmp, 'must-not-exist') };
  const p = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  const out = JSON.parse(p.stdout.trim().split('\n').pop());
  assert.equal(out.health, 200);
  assert.equal(out.demo, 503);
  assert.match(out.body.error, /email us directly/);
  assert.match(p.stderr, /DATABASE_URL is not set/);
  assert.equal(fs.existsSync(env.DATA_DIR), false);
});
