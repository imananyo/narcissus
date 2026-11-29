# Narcissus — enterprise AI agents, GenAI & RAG

Marketing website **with a backend**: a small Node server serves the site and handles demo bookings.

## Run it
Double-click **`Start Narcissus.cmd`** (or `npm start`), then open http://127.0.0.1:4410.
Requires Node.js 22.13+ (uses the built-in `node:sqlite`). One dependency: `nodemailer`.

## How a demo booking works
1. A visitor fills in the form (name, work email, company, interest, optional phone/WhatsApp, preferred contact).
2. `POST /api/demo` validates it, blocks bots (hidden honeypot field + "filled in under 2 s" check) and rate-limits to 5 bookings per IP per hour.
3. The lead is saved to `data/leads.db` (SQLite), then emailed to `LEAD_TO_EMAIL`. Reply-To is set to the visitor, so you can just hit Reply. If the visitor left a number, the email has a "Message lead on WhatsApp" button.
4. Only after the booking is saved does the server return a WhatsApp link (`wa.me/OWNER_WHATSAPP`) and the page shows "Chat with us on WhatsApp".
5. If sending fails or SMTP isn't set up yet, the lead stays in the database and the server retries every 5 minutes (up to 10 attempts).

**Privacy:** the WhatsApp number lives only in `.env` and reaches the browser only in the response to a successful booking. The owner email is shown publicly in the Book a demo section by owner request (2026-11-29). It is written directly in the HTML as a plain mailto link.

## Email setup (required for lead emails)
Gmail needs an **App Password** (your normal password won't work):
1. Google Account → Security → turn on 2-Step Verification.
2. Google Account → Security → App passwords → create one named "Narcissus".
3. Paste the 16-character password into `.env` as `SMTP_PASS=` and restart the server.
Check with http://127.0.0.1:4410/api/health → `"mail":"configured"`.

## Files
- `server.js` — static server, `/api/demo`, `/api/health`, security headers (CSP), SQLite storage, email + retry
- `.env` — private settings (gitignored). `.env.example` is the template.
- `public/` — `index.html`, `styles.css`, `app.js`, `assets/mark.svg`
- `data/leads.db` — all leads (gitignored)

## Deploying
Any Node host works (Render, Railway, a VPS). Set the `.env` values as environment variables, `HOST=0.0.0.0`, `TRUST_PROXY=1`, and use a persistent disk for `data/` (or set `DATA_DIR`). Static-only hosts (GitHub Pages, Netlify static) **won't** run the backend.

## Content to confirm before going live
- **RailwayOps AI** case study: no project files were found on this machine, so it was written from the brief "AI for Indian Railways". Check every claim.
- Headline metrics (12 weeks, 94 %, 60 %, 99.9 %) and footer certifications (SOC 2, ISO 27001) are placeholders.
- Client names (Databydupwork, Devyuth, Beacon Overseas) are shown as text wordmarks. Swap in real logos with permission.

## Interface reference (studied with REA, Nov 2026)
Layout follows routerplus.com's section rhythm, captured via REA (`inspect_web_page`, `capture_web_screenshot`). Brand, copy, colours, fonts and artwork are original.


## SEO and AI discovery files
- `/robots.txt`: allows all crawlers, including GPTBot, ClaudeBot, PerplexityBot and Google-Extended, and blocks `/api/`.
- `/sitemap.xml`: lists the home page and `llms.txt`; `lastmod` is taken from `index.html`.
- `/llms.txt`: a plain-language summary of Narcissus (services, work, clients, contact) for AI assistants, following the llms.txt convention.

These live in `public/` with `{{SITE_URL}}` placeholders, which the server fills in. **Before going live, set `SITE_URL=https://your-domain` in `.env`.** If it's empty, the address the visitor used is filled in instead. When you add or change projects, update `public/llms.txt` too.
