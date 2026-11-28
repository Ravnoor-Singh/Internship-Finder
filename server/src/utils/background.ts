import { waitUntil } from '@vercel/functions';
import { logger } from './logger.js';

/**
 * Runs work after the HTTP response is sent. On a long-running server the
 * promise simply continues; on Vercel, waitUntil keeps the function alive
 * until it settles (up to the function's maxDuration).
 */
export function runInBackground(work: Promise<unknown>, label = 'background task') {
  const safe = work.catch((err) => logger.error(`${label} failed`, err));
  try {
    waitUntil(safe);
  } catch {
    // Not running on Vercel: nothing else to do.
  }
}
