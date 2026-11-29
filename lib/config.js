// Shared configuration for the local server (scripts/serve.js) and the Vercel functions (api/).
// Locally, values come from .env. On Vercel they come from Project → Settings → Environment Variables.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const TEMPLATES_DIR = path.join(ROOT, 'templates');

export const IS_VERCEL = Boolean(process.env.VERCEL);

// Load .env for local development only; never overrides variables that are already set.
const envFile = path.join(ROOT, '.env');
if (!IS_VERCEL && fs.existsSync(envFile)) {
  try { process.loadEnvFile(envFile); } catch (e) { console.warn(`[config] could not read .env: ${e.message}`); }
}

const env = process.env;
export const cfg = {
  port: +(env.PORT || 4410),
  host: env.HOST || '127.0.0.1',
  leadTo: env.LEAD_TO_EMAIL || '',
  whatsapp: (env.OWNER_WHATSAPP || '').replace(/\D/g, ''),
  smtpHost: env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: +(env.SMTP_PORT || 465),
  smtpUser: env.SMTP_USER || '',
  smtpPass: (env.SMTP_PASS || '').replace(/\s/g, ''),
  // Vercel always sits behind its own proxy, so forwarded headers are trustworthy there.
  trustProxy: IS_VERCEL || env.TRUST_PROXY === '1',
  siteUrl: (env.SITE_URL || '').trim().replace(/\/+$/, ''),
  databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
  dataDir: env.DATA_DIR || path.join(ROOT, 'data'),
  cronSecret: env.CRON_SECRET || '',
};

export const mailReady = () => Boolean(cfg.leadTo && cfg.smtpUser && cfg.smtpPass);
