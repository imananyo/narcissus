// GET /api/cron/retry-emails — called daily by Vercel Cron (see vercel.json); requires CRON_SECRET.
import { handleRetry } from '../../lib/handlers.js';
import { wrap } from '../../lib/vercel.js';

export default wrap(r => handleRetry(r));
