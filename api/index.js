// Vercel serverless entry point: the whole Express API runs in one function.
// The server is compiled to server/dist by the build step (see vercel.json).
import { createApp } from '../server/dist/app.js';
import { ensureDatabase } from '../server/dist/config/db.js';
import { loadRates } from '../server/dist/services/fxService.js';

const app = createApp();
let ratesLoaded = false;

// Connects on the first request, and re-connects whenever the connection has
// dropped since (a paused-and-resumed instance, an idle socket closed by Atlas).
async function connect() {
  await ensureDatabase();
  if (!ratesLoaded) {
    ratesLoaded = true;
    // Exchange rates are best-effort; matching falls back gracefully without them.
    loadRates().catch(() => {
      ratesLoaded = false;
    });
  }
}

export default async function handler(req, res) {
  try {
    try {
      await connect();
    } catch (first) {
      // A new instance can hit a brief network or Atlas hiccup: retry once before giving up.
      console.warn('Database connection failed, retrying once:', first?.name ?? 'Error', first?.message ?? first);
      await connect();
    }
  } catch (err) {
    console.error('Database connection failed:', err?.name ?? 'Error', err?.message ?? err);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        message: 'The database is not reachable right now. Please try again in a moment.',
        code: 'DB_UNAVAILABLE',
      }),
    );
    return;
  }
  return app(req, res);
}
