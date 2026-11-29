// Glue between Vercel's Node.js (req, res) functions and the shared handlers.
import { SEC_HEADERS, clientIp } from './handlers.js';

export function toRequest(req) {
  let body;
  try { body = req.body; } catch { body = '\u0000invalid'; } // Vercel's body getter throws on malformed JSON
  return { method: req.method, headers: req.headers, body, ip: clientIp(req.headers, req.socket?.remoteAddress) };
}

export function sendResult(res, { status, body, type, headers = {} }) {
  res.statusCode = status;
  for (const [k, v] of Object.entries({ ...SEC_HEADERS, ...headers })) res.setHeader(k, v);
  if (type) res.setHeader('Content-Type', type);
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export function wrap(fn) {
  return async (req, res) => {
    try { sendResult(res, await fn(toRequest(req), req)); }
    catch (e) {
      console.error(`[api] ${req.method} ${req.url}: ${e.stack || e.message}`);
      if (!res.headersSent) sendResult(res, { status: 500, body: { ok: false, error: 'Server error.' }, type: 'application/json; charset=utf-8' });
    }
  };
}
