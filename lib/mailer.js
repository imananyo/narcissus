// Lead notification email (SMTP via Nodemailer). Credentials stay server-side.
import nodemailer from 'nodemailer';
import { cfg, mailReady } from './config.js';
import { getDb } from './db.js';

let transport = null;
let testTransport = null;
function getTransport() {
  if (testTransport) return testTransport;
  if (!mailReady()) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: cfg.smtpHost, port: cfg.smtpPort, secure: cfg.smtpPort === 465,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
      connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000,
    });
  }
  return transport;
}
export function setTransportForTests(t) { testTransport = t; }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').slice(0, 120);

export function buildLeadEmail(lead) {
  const waLead = lead.phone ? `https://wa.me/${lead.phone.replace(/\D/g, '')}` : '';
  const rows = [['Name', lead.name], ['Work email', lead.email], ['Company', lead.company], ['Interest', lead.interest],
    ['Phone / WhatsApp', lead.phone || '—'], ['Preferred contact', lead.contact_pref], ['Message', lead.message || '—'],
    ['Received', new Date(lead.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'], ['Lead ID', lead.id]];
  return {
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
  };
}

/**
 * Send the notification for one lead. The lead is claimed atomically first, so two workers
 * (the booking request and the scheduled retry) never send the same lead at the same time.
 * Returns 'sent' | 'failed' | 'not_configured' | 'skipped'.
 */
export async function sendLeadEmail(id) {
  const db = await getDb();
  const t = getTransport();
  if (!t) {
    // Leave the lead pending; it is emailed once SMTP is configured (scheduled retry).
    await db.noteError(id, 'SMTP not configured');
    return 'not_configured';
  }
  const lead = await db.claimForSending(id);
  if (!lead) return 'skipped';
  try {
    await t.sendMail(buildLeadEmail(lead));
    await db.markSent(id);
    return 'sent';
  } catch (err) {
    console.error(`[mail] lead ${id} failed: ${err.message}`);
    await db.markFailed(id, 'failed', err.message);
    return 'failed';
  }
}

export async function retryPendingEmails(limit = 20) {
  const result = { checked: 0, sent: 0, failed: 0, skipped: 0, not_configured: 0 };
  if (!getTransport()) { result.not_configured = 1; return result; }
  const db = await getDb();
  for (const id of await db.listRetryableIds(limit)) {
    result.checked++;
    result[await sendLeadEmail(id)]++;
  }
  return result;
}
