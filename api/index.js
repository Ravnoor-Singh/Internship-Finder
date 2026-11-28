// Vercel serverless entry point: the whole Express API runs in one function.
// The server is compiled to server/dist by the build step (see vercel.json).
import { createApp } from '../server/dist/app.js';
import { connectDatabase } from '../server/dist/config/db.js';
import { loadRates } from '../server/dist/services/fxService.js';

const app = createApp();
let ready = null;

function connect() {
  if (!ready) {
    ready = connectDatabase().catch((err) => {
      ready = null; // retry on the next request
      throw err;
    });
    // Exchange rates are best-effort; matching falls back gracefully without them.
    ready.then(() => loadRates()).catch(() => undefined);
  }
  return ready;
}

export default async function handler(req, res) {
  try {
    await connect();
  } catch (err) {
    console.error('Database connection failed:', err?.message ?? err);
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
