import crypto from 'node:crypto';
import mongoose from 'mongoose';
import pLimit from 'p-limit';
import { env } from '../../config/env.js';
import { ApiCache } from '../../models/ApiCache.js';
import { UpstreamError, type HttpClient } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';

/**
 * The one way the app talks to SerpApi (Google Jobs, Google Search). Every
 * SerpApi-based source goes through `serpSearch`. For each request it:
 *
 *  1. normalises the parameters into a cache key (never containing the API key)
 *  2. joins an identical request already running in this instance
 *  3. answers from the in-memory, then the MongoDB cache
 *  4. takes a lease (lock) in MongoDB so only one instance anywhere calls
 *     SerpApi for this key; others wait for its answer
 *  5. re-checks the cache once it holds the lease (another owner may just have finished)
 *  6. calls SerpApi, validates and classifies the answer
 *  7. caches valid answers ("no results" included; failures never)
 *  8. releases the lease, but only if it still owns it
 *
 * Leases: each holder has a random owner token. Taking a lease is one atomic
 * upsert on a unique key, so two instances can never both hold it. The holder
 * renews it while it works; release and renewal only match its own token, so a
 * holder whose lease expired can never delete or extend a newer holder's lease.
 *
 * A waiting instance never starts the same paid request just because it waited
 * long enough: it takes over only a lease that expired (its holder died) or was
 * released without an answer (its holder failed); after `waitMs` it gives up
 * with an explicit error.
 *
 * When MongoDB cannot be used for coordination (not connected, or the lock
 * write fails), the request still runs, deduplicated within this instance and
 * limited to one uncoordinated SerpApi call at a time per instance, and a
 * warning is logged. That degradation is deliberate: searches keep working, and
 * at worst each instance makes the call once.
 */

export type SerpParams = Record<string, string | number | undefined>;

export interface SerpTuning {
  /** Initial lease length; the holder renews it every `renewEveryMs` while it works. */
  leaseMs: number;
  renewEveryMs: number;
  /** How long a waiting instance waits for another holder's answer before giving up. */
  waitMs: number;
  /** Backoff between cache checks while waiting: starts here, doubles, capped, plus jitter. */
  pollMinMs: number;
  pollMaxMs: number;
  /** Entries kept in the per-instance memory cache. */
  memoryEntries: number;
}

/** Defaults sized for the HTTP client: 30 s timeout, one retry, so a call takes at most about 62 s. */
export const DEFAULT_SERP_TUNING: SerpTuning = {
  leaseMs: 30_000,
  renewEveryMs: 10_000,
  waitMs: 75_000,
  pollMinMs: 250,
  pollMaxMs: 2_000,
  memoryEntries: 300,
};

/** How long a SerpApi response is reused (SERPAPI_CACHE_TTL_HOURS, default 6). */
export function serpCacheTtlSec(): number {
  return Math.round(env.SERPAPI_CACHE_TTL_HOURS * 3600);
}

/** Parameters as they are sent: values trimmed, whitespace collapsed, empty ones dropped. */
export function normalizeSerpParams(params: SerpParams): [string, string][] {
  return Object.entries(params)
    .filter(([k, v]) => k !== 'api_key' && v !== undefined && String(v).trim() !== '')
    .map(([k, v]) => [k, String(v).replace(/\s+/g, ' ').trim()] as [string, string])
    .sort(([a], [b]) => a.localeCompare(b));
}

/**
 * A stable cache key: every parameter that changes the response (engine, query,
 * location, language, page size...), sorted, with the query compared without
 * letter case. Never includes the API key or anything about the user.
 */
export function serpCacheKey(params: SerpParams): string {
  const parts = normalizeSerpParams(params).map(([k, v]) => [k, k === 'q' ? v.toLowerCase() : v]);
  return `serpapi:${crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)}`;
}

/** Turns a SerpApi `error` message into a classified failure, or null for "no results" (a valid answer). */
export function classifySerpError(message: string): UpstreamError | null {
  const m = message.toLowerCase();
  if (/hasn't returned any results|has not returned any results|no results/.test(m)) return null;
  if (/run out of searches|searches? (left|remaining)|monthly|quota|plan.*(limit|exceeded)|upgrade your plan/.test(m)) {
    return new UpstreamError('SerpApi search quota used up', 'rate_limit', 429);
  }
  if (/too many requests|rate limit|throttl/.test(m)) return new UpstreamError('SerpApi rate limit reached', 'rate_limit', 429);
  if (/invalid api key|api key|api_key|unauthori[sz]ed|forbidden/.test(m)) return new UpstreamError('SerpApi rejected the API key', 'auth', 401);
  return new UpstreamError(`SerpApi: ${message.slice(0, 160)}`, 'server', 502);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dbReady = () => mongoose.connection.readyState === 1;
const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

/** What happened to one request, for logs and tests. */
export type SerpOutcome = 'memory' | 'joined' | 'cache' | 'waited' | 'fetched' | 'fetched-uncoordinated';

export interface SerpService {
  search<T extends { error?: string }>(params: SerpParams, http: HttpClient): Promise<T>;
  /** Drops this instance's memory cache and in-flight requests (tests, scripts). */
  clearMemory(): void;
  /** How the most recent requests were answered (newest last, at most 50). */
  readonly outcomes: SerpOutcome[];
  readonly tuning: SerpTuning;
}

/**
 * One SerpApi service, i.e. one "instance": its own memory cache and in-flight
 * map, sharing MongoDB with every other instance. The app uses a single one;
 * tests create several to simulate separate serverless instances.
 */
export function createSerpService(tuning: Partial<SerpTuning> = {}): SerpService {
  const t: SerpTuning = { ...DEFAULT_SERP_TUNING, ...tuning };
  const memory = new Map<string, { expiresAt: number; body: string }>();
  const inFlight = new Map<string, Promise<unknown>>();
  const outcomes: SerpOutcome[] = [];
  /** At most this many SerpApi calls at once in this instance. */
  const upstream = pLimit(4);
  /** Calls made while MongoDB coordination is unavailable: one at a time, to avoid a burst. */
  const uncoordinated = pLimit(1);

  const note = (o: SerpOutcome) => {
    outcomes.push(o);
    if (outcomes.length > 50) outcomes.shift();
  };

  function memoryGet(key: string): string | undefined {
    const hit = memory.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      memory.delete(key);
      return undefined;
    }
    return hit.body;
  }

  function memorySet(key: string, body: string) {
    if (memory.size >= t.memoryEntries) memory.delete(memory.keys().next().value as string);
    memory.set(key, { expiresAt: Date.now() + serpCacheTtlSec() * 1000, body });
  }

  async function dbGet(key: string): Promise<string | undefined> {
    if (!dbReady()) return undefined;
    try {
      const hit = await ApiCache.findOne({ key, provider: 'serpapi', expiresAt: { $gt: new Date() } }).lean();
      return hit?.body;
    } catch (err) {
      logger.warn(`SerpApi cache read failed: ${(err as Error).message}`);
      return undefined;
    }
  }

  async function dbSet(key: string, params: SerpParams, body: string) {
    if (!dbReady()) return;
    const label = `${params.engine ?? ''}: ${String(params.q ?? '').slice(0, 200)}${params.location ? ` @ ${params.location}` : ''}`;
    await ApiCache.updateOne(
      { key },
      { $set: { provider: 'serpapi', label, body, expiresAt: new Date(Date.now() + serpCacheTtlSec() * 1000) } },
      { upsert: true },
    ).catch((err) => logger.warn(`SerpApi cache write failed: ${(err as Error).message}`));
  }

  /**
   * Takes the lease for `lockKey` with `owner`, atomically. Matches only a lease
   * that has expired (or none: then the upsert inserts one); a live lease makes
   * the insert hit the unique `key` index, so exactly one contender wins.
   * Returns 'acquired', 'held' (someone else has a live lease) or 'unavailable' (MongoDB error).
   */
  async function acquire(lockKey: string, owner: string): Promise<'acquired' | 'held' | 'unavailable'> {
    const now = Date.now();
    try {
      const r = await ApiCache.updateOne(
        { key: lockKey, expiresAt: { $lte: new Date(now) } },
        { $set: { provider: 'serpapi-lock', body: '{}', owner, lockedAt: new Date(now), expiresAt: new Date(now + t.leaseMs) } },
        { upsert: true },
      );
      return r.upsertedCount === 1 || r.modifiedCount === 1 ? 'acquired' : 'held';
    } catch (err) {
      if (isDuplicateKey(err)) return 'held';
      logger.warn(`SerpApi lease could not be taken (${(err as Error).message}); continuing without cross-instance coordination`);
      return 'unavailable';
    }
  }

  /** Extends the lease only while `owner` still holds it. False once it has lost it. */
  async function renew(lockKey: string, owner: string): Promise<boolean> {
    try {
      const r = await ApiCache.updateOne({ key: lockKey, owner }, { $set: { expiresAt: new Date(Date.now() + t.leaseMs) } });
      return r.matchedCount === 1;
    } catch {
      return false;
    }
  }

  /** Deletes the lease only if `owner` still holds it: one conditional delete, never another holder's lease. */
  async function release(lockKey: string, owner: string) {
    await ApiCache.deleteOne({ key: lockKey, owner }).catch((err) => logger.warn(`SerpApi lease release failed: ${(err as Error).message}`));
  }

  async function fetchFromSerpApi<T>(params: SerpParams, http: HttpClient): Promise<{ body: string; data: T }> {
    const qs = new URLSearchParams();
    for (const [k, v] of normalizeSerpParams(params)) qs.set(k, v);
    qs.set('api_key', env.SERPAPI_API_KEY);
    // No HTTP-level caching: only valid answers are cached, by this module.
    // Timeouts, network errors, 429 and 5xx are retried once by the HTTP client.
    const data = await http.getJson<T & { error?: string }>(`https://serpapi.com/search.json?${qs}`, { timeoutMs: 30000 });
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new UpstreamError('SerpApi returned an unexpected response', 'malformed');
    }
    if (typeof data.error === 'string') {
      const failure = classifySerpError(data.error);
      if (failure) throw failure;
    }
    return { body: JSON.stringify(data), data };
  }

  /** Calls SerpApi as the lease holder, renewing the lease until the call ends. */
  async function fetchAsOwner<T>(key: string, lockKey: string, owner: string, params: SerpParams, http: HttpClient): Promise<T> {
    let lost = false;
    const timer = setInterval(() => {
      void renew(lockKey, owner).then((ok) => {
        if (!ok && !lost) {
          lost = true;
          logger.warn('SerpApi lease was lost while the request was running (it ran longer than the lease)');
        }
      });
    }, t.renewEveryMs);
    timer.unref?.();
    try {
      // Another owner may have finished between our cache miss and taking the lease.
      const cached = await dbGet(key);
      if (cached) {
        memorySet(key, cached);
        note('cache');
        return JSON.parse(cached) as T;
      }
      const { body, data } = await upstream(() => fetchFromSerpApi<T>(params, http));
      memorySet(key, body);
      await dbSet(key, params, body);
      note('fetched');
      return data;
    } finally {
      clearInterval(timer);
      await release(lockKey, owner);
    }
  }

  async function resolve<T>(key: string, params: SerpParams, http: HttpClient): Promise<T> {
    const cached = await dbGet(key);
    if (cached) {
      memorySet(key, cached);
      note('cache');
      return JSON.parse(cached) as T;
    }

    const runUncoordinated = async () => {
      const { body, data } = await uncoordinated(() => upstream(() => fetchFromSerpApi<T>(params, http)));
      memorySet(key, body);
      await dbSet(key, params, body);
      note('fetched-uncoordinated');
      return data;
    };
    if (!dbReady()) return runUncoordinated();

    const lockKey = `lock:${key}`;
    const owner = crypto.randomUUID();
    const first = await acquire(lockKey, owner);
    if (first === 'acquired') return fetchAsOwner<T>(key, lockKey, owner, params, http);
    if (first === 'unavailable') return runUncoordinated();

    // Another instance is making this exact request: wait for its answer instead of paying twice.
    const until = Date.now() + t.waitMs;
    let delay = t.pollMinMs;
    while (Date.now() < until) {
      await sleep(Math.min(delay, Math.max(0, until - Date.now())) + Math.random() * t.pollMinMs);
      delay = Math.min(delay * 2, t.pollMaxMs);
      const shared = await dbGet(key);
      if (shared) {
        memorySet(key, shared);
        note('waited');
        return JSON.parse(shared) as T;
      }
      // Only a lease that expired (holder died) or was released without an answer (holder failed) can be taken.
      const again = await acquire(lockKey, owner);
      if (again === 'acquired') return fetchAsOwner<T>(key, lockKey, owner, params, http);
      if (again === 'unavailable') return runUncoordinated();
    }
    throw new UpstreamError('SerpApi: the same search is still running in another instance; try again shortly', 'timeout');
  }

  return {
    outcomes,
    tuning: t,
    clearMemory() {
      memory.clear();
      inFlight.clear();
    },
    async search<T extends { error?: string }>(params: SerpParams, http: HttpClient): Promise<T> {
      if (!env.SERPAPI_API_KEY) throw new UpstreamError('SERPAPI_API_KEY is not set', 'auth');
      const key = serpCacheKey(params);
      const mem = memoryGet(key);
      if (mem) {
        note('memory');
        return JSON.parse(mem) as T;
      }
      // The same request is already running in this instance: share its result (or its failure).
      const running = inFlight.get(key);
      if (running) {
        note('joined');
        return running as Promise<T>;
      }
      const work = resolve<T>(key, params, http);
      inFlight.set(key, work);
      try {
        return await work;
      } finally {
        inFlight.delete(key);
      }
    },
  };
}

/** The app's SerpApi service (one per serverless instance). */
export const serp = createSerpService();

/** Calls SerpApi through the app's service. See `createSerpService`. */
export function serpSearch<T extends { error?: string }>(params: SerpParams, http: HttpClient): Promise<T> {
  return serp.search<T>(params, http);
}

/** Drops the app service's memory cache and in-flight requests (tests, scripts). */
export function clearSerpMemory() {
  serp.clearMemory();
}
