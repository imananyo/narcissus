// Serves /robots.txt, /sitemap.xml and /llms.txt (rewritten here by vercel.json) with SITE_URL filled in.
import { handleSeo } from '../lib/handlers.js';
import { wrap } from '../lib/vercel.js';

export default wrap((r, req) => {
  const name = new URL(req.url, 'http://x').searchParams.get('file') || '';
  return handleSeo(name, r.headers);
});
