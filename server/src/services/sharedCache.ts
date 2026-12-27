import crypto from 'node:crypto';
import zlib from 'node:zlib';
import mongoose from 'mongoose';
import pLimit from 'p-limit';
import { ApiCache } from '../models/ApiCache.js';
import { UpstreamError } from '../utils/http.js';
import { logger } from '../utils/logger.js';

/**
 * Provider responses shared by every serverless instance, so a source is asked
 * once per cache period instead of once per instance. For each key it:
 *  1. joins an identical request already running in this instance
 *  2. answers from MongoDB
 *  3. takes a lease so only one instance anywhere loads the value; others wait for it
 *  4. stores the answer (failures are never stored) and releases its own lease
 *
 * A lease has a random owner token, is taken with one atomic upsert on a unique
 * key, is renewed while its holder works, and can only be renewed or released by
 * its owner. If MongoDB cannot coordinate, the value is still loaded.
 */
export interface CacheTuning {
  leaseMs: number;
  renewEveryMs: number;
  /** How long to wait for another holder's answer before giving up. */
  waitMs: number;
  pollMinMs: number;
  pollMaxMs: number;
}
const DEFAULTS: CacheTuning = { leaseMs: 20_000, renewEveryMs: 7_000, waitMs: 40_000, pollMinMs: 100, pollMaxMs: 1_500 };

/** MongoDB documents are limited to 16 MB; anything near that is served but not stored. */
const MAX_STORED = 12 * 1024 * 1024;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

export function createSharedCache(tuning: Partial<CacheTuning> = {}) {
  const t = { ...DEFAULTS, ...tuning };
  const inFlight = new Map<string, Promise<string>>();
  /** Loads made while coordination is unavailable: a few at a time, to avoid a burst. */
  const uncoordinated = pLimit(4);

  async function read(key: string): Promise<string | undefined> {
    const hit = await ApiCache.findOne({ key, expiresAt: { $gt: new Date() } }).select('body').lean();
    return hit ? zlib.gunzipSync(Buffer.from(hit.body, 'base64')).toString('utf8') : undefined;
  }

  async function write(key: string, provider: string, body: string, ttlSec: number) {
    const packed = zlib.gzipSync(body).toString('base64');
    if (packed.length > MAX_STORED) return;
    await ApiCache.updateOne({ key }, { $set: { provider, body: packed, expiresAt: new Date(Date.now() + ttlSec * 1000) } }, { upsert: true }).catch((err) =>
      logger.warn(`Response cache write failed: ${(err as Error).message}`),
    );
  }

  /** Matches only an expired lease (or none); a live one makes the insert hit the unique index, so one contender wins. */
  async function acquire(lock: string, owner: string): Promise<boolean> {
    const now = Date.now();
    try {
      const r = await ApiCache.updateOne(
        { key: lock, expiresAt: { $lte: new Date(now) } },
        { $set: { provider: 'lock', body: '-', owner, lockedAt: new Date(now), expiresAt: new Date(now + t.leaseMs) } },
        { upsert: true },
      );
      return r.upsertedCount === 1 || r.modifiedCount === 1;
    } catch (err) {
      if (isDuplicateKey(err)) return false;
      throw err;
    }
  }

  async function loadAsOwner(key: string, lock: string, owner: string, provider: string, ttlSec: number, load: () => Promise<string>) {
    const renewal = setInterval(() => {
      void ApiCache.updateOne({ key: lock, owner }, { $set: { expiresAt: new Date(Date.now() + t.leaseMs) } }).catch(() => undefined);
    }, t.renewEveryMs);
    renewal.unref?.();
    try {
      // Another owner may have finished between our cache miss and taking the lease.
      const stored = await read(key).catch(() => undefined);
      if (stored !== undefined) return stored;
      const body = await load();
      await write(key, provider, body, ttlSec);
      return body;
    } finally {
      clearInterval(renewal);
      await ApiCache.deleteOne({ key: lock, owner }).catch((err) => logger.warn(`Cache lease release failed: ${(err as Error).message}`));
    }
  }

  async function resolve(key: string, provider: string, ttlSec: number, load: () => Promise<string>): Promise<string> {
    if (mongoose.connection.readyState !== 1) return uncoordinated(load);
    const lock = `lock:${key}`;
    const owner = crypto.randomUUID();
    const until = Date.now() + t.waitMs;
    for (let delay = t.pollMinMs; ; delay = Math.min(delay * 2, t.pollMaxMs)) {
      let mine: boolean;
      try {
        const stored = await read(key);
        if (stored !== undefined) return stored;
        mine = await acquire(lock, owner);
      } catch (err) {
        logger.warn(`Response cache unavailable (${(err as Error).message}); loading without it`);
        return uncoordinated(load);
      }
      if (mine) return loadAsOwner(key, lock, owner, provider, ttlSec, load);
      // Another instance is loading this: wait for its answer instead of asking the provider twice.
      if (Date.now() + delay > until) throw new UpstreamError(`${provider}: the same request is still running elsewhere; try again shortly`, 'timeout');
      await sleep(delay * (1 + Math.random() / 2));
    }
  }

  return {
    /** The cached body for `id`, or the result of `load`, which runs at most once at a time everywhere. */
    get(id: string, provider: string, ttlSec: number, load: () => Promise<string>): Promise<string> {
      const key = `http:${crypto.createHash('sha256').update(id).digest('hex')}`;
      const running = inFlight.get(key);
      if (running) return running;
      const work = resolve(key, provider, ttlSec, load).finally(() => inFlight.delete(key));
      inFlight.set(key, work);
      return work;
    },
  };
}

export const sharedCache = createSharedCache();
