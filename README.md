# Narcissus — enterprise AI agents, GenAI & RAG

Marketing website with a small backend for demo bookings. Deploys to **Vercel** from GitHub; runs locally on Windows with one command.

## Architecture

| Part | Local (`npm start`) | Vercel (production) |
|---|---|---|
| Website (`public/`) | served by `scripts/serve.js` | static files on Vercel's CDN |
| `POST /api/demo`, `GET /api/health` | `scripts/serve.js` | functions in `api/` |
| `/robots.txt`, `/sitemap.xml`, `/llms.txt` | rendered from `templates/` | `api/seo.js` (via `vercel.json` rewrites) |
| Lead database | SQLite, `data/leads.db` | PostgreSQL via `DATABASE_URL` (required) |
| Retry of unsent emails | every 5 min inside the server | Vercel Cron, daily → `/api/cron/retry-emails` |

All request logic lives in `lib/` and is shared by both, so local and production behave the same:
- `lib/config.js` reads settings (loads `.env` locally only).
- `lib/db.js` has two database adapters (PostgreSQL and SQLite) with the same API.
- `lib/mailer.js` builds and sends the lead email, with retries.
- `lib/handlers.js` handles each endpoint.
- `lib/vercel.js` connects the functions in `api/` to those handlers.

Why: Vercel's filesystem is read-only and its functions stop when they respond, so the old single `server.js` (which created `./data` and used in-process timers) crashed there with `ENOENT: mkdir '/var/task/data'`.

## Run locally (Windows)
Double-click **`Start Narcissus.cmd`**, or in a terminal (VS Code: Ctrl+`):
```
npm install     # first time
npm start       # http://127.0.0.1:4410
npm run dev     # same, restarts when server code or .env changes
npm test        # 14 API tests (SQLite); TEST_DATABASE_URL=postgres://… npm test runs them on PostgreSQL
```
Requires Node.js 22.13+. Settings come from `.env` (copy `.env.example`). With `DATABASE_URL` empty, leads go to `data/leads.db`.

## Deploy: GitHub → Vercel

1. **Database.** In the Vercel project go to **Storage**, then **Create / Connect Database**, pick **Neon (Postgres)** and connect it to the project. This sets `DATABASE_URL` for you. Any other PostgreSQL works too: set `DATABASE_URL` yourself. The `leads` table is created automatically on first use.
2. **Environment variables** (Project → Settings → Environment Variables, Production):

   | Variable | Required | Notes |
   |---|---|---|
   | `DATABASE_URL` | **yes** | PostgreSQL connection string (added by step 1). Without it bookings return "temporarily unavailable" and the logs say why. |
   | `LEAD_TO_EMAIL` | for email | where lead notifications go |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | for email | Gmail: `smtp.gmail.com`, `465`, your address, an **App Password**. If these are missing the site still works; leads are stored and emailed once they're set. |
   | `OWNER_WHATSAPP` | optional | digits with country code; returned as a WhatsApp link after a booking |
   | `SITE_URL` | recommended | `https://your-domain`, used in robots.txt, sitemap.xml and llms.txt (defaults to the deployment's own https address) |
   | `CRON_SECRET` | recommended | 16+ random characters; protects the email-retry job |

   `PORT`, `HOST` and `TRUST_PROXY` are only used locally.
3. **Build settings.** Leave everything on defaults. `vercel.json` sets Framework = Other, output = `public/`, the functions, the rewrites, the security headers and the daily cron.
4. Push to `main`. Vercel builds and deploys automatically. Redeploy after changing environment variables.

**Check after deploying:** `/api/health` should return `{"ok":true,"mail":"configured"}`. Then submit a test booking and confirm the email arrives.

### Email delivery and retries
A booking is saved first, then the email is sent before the response returns (up to 9 s). If sending fails or times out, the lead stays in the database as `failed` or `pending` and is retried:
- by **Vercel Cron once a day** (the Hobby plan allows at most one run per day; on Pro you can change `crons[0].schedule` in `vercel.json`, e.g. `*/15 * * * *`),
- or immediately with: `curl -H "Authorization: Bearer $CRON_SECRET" https://your-domain/api/cron/retry-emails`.

Before sending, each lead is claimed atomically in the database, so the booking request and the retry job never email the same lead twice. A lead that has been stuck in `sending` for 10 minutes becomes retryable again, and each lead gets up to 10 attempts.

### Reading leads
Production leads are in the `leads` table of your Postgres database: Neon console → SQL Editor → `SELECT * FROM leads ORDER BY created_at DESC;`. Local leads are in `data/leads.db`.

## Privacy and security
- The owner email is shown publicly in the Book a demo section by the owner's request. The WhatsApp number stays in environment variables and reaches the browser only in the response to a saved booking. SMTP credentials never leave the server.
- `.env`, `.env*.local`, `data/` and `.vercel/` are git-ignored. `.vercelignore` also keeps them out of CLI deploys.
- Content-Security-Policy and other security headers are set both by the functions and by `vercel.json` for static files. A test checks that the two match.
- Bot protection: a honeypot field, a minimum fill time, and a limit of 5 bookings per IP per hour (counted in the database, so it works across serverless instances).

## Content to confirm before going live
- **RailwayOps AI** case study was written from the brief "AI for Indian Railways". Check every claim.
- Headline metrics (12 weeks, 94 %, 60 %, 99.9 %) and footer certifications (SOC 2, ISO 27001) are placeholders.
- When you add projects to the Work section, update `templates/llms.txt` too.

## Interface reference (studied with REA, Nov 2026)
Layout follows routerplus.com's section rhythm, captured via REA (`inspect_web_page`, `capture_web_screenshot`). Brand, copy, colours, fonts and artwork are original.
