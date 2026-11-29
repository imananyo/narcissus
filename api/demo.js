// POST /api/demo — save a demo booking, email the owner, return the WhatsApp link.
import { handleDemo } from '../lib/handlers.js';
import { wrap } from '../lib/vercel.js';

export default wrap(r => handleDemo(r));
