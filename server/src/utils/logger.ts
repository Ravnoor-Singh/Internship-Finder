/* Tiny levelled logger. Never pass secrets or CV contents to it. */
const quiet = process.env.NODE_ENV === 'test';
const stamp = () => new Date().toISOString();

export const logger = {
  info: (...args: unknown[]) => {
    if (!quiet) console.log(`[${stamp()}] INFO`, ...args);
  },
  warn: (...args: unknown[]) => {
    if (!quiet) console.warn(`[${stamp()}] WARN`, ...args);
  },
  error: (...args: unknown[]) => {
    console.error(`[${stamp()}] ERROR`, ...args);
  },
};
