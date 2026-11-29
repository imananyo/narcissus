// GET /api/health
import { handleHealth } from '../lib/handlers.js';
import { wrap } from '../lib/vercel.js';

export default wrap(() => handleHealth());
