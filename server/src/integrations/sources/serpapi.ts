import crypto from 'node:crypto';
import mongoose from 'mongoose';
import pLimit from 'p-limit';
import { env } from '../../config/env.js';
import { ApiCache } from '../../models/ApiCache.js';
import { UpstreamError, type HttpClient } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';

/**
 * The one way the app talks to SerpApi (Google Jobs, Google Search). Every
 * SerpApi-based source goes through `serpSearch`, which gives them the same:
 *  - key check and request building (the key is added here, never cached or logged)
 *  - response validation and error classification
 *  - caching: in memory per instance, and in MongoDB (ApiCache) across instances
 *  - deduplication: identical requests running at the same time share one call,
 *    within an instance (a shared promise) and across serverless instances
 *    (a short-lived lock document in MongoDB)
 * Failed requests (bad key, quota, network) are never cached.
 */

export type SerpParams = Record<string, string | number | undefined>;

/** Tunables. Exported so tests can shorten the waits. */
export const serpTuning = {
  /** A lock left by an instance that died is ignored after this long. */
  lockTtlMs: 45_000,
  /** How long to wait for another instance that is already making the same request. */
  lockWaitMs: 25_000,
  lockPollMs: 500,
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

// ---------- in-memory layer (per instance) ----------
const memory = new Map<string, { expiresAt: number; body: string }>();
const inFlight = new Map<string, Promise<unknown>>();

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
  if (memory.size >= serpTuning.memoryEntries) memory.delete(memory.keys().next().value as string);
  memory.set(key, { expiresAt: Date.now() + serpCacheTtlSec() * 1000, body });
}

/** For tests and scripts. */
export function clearSerpMemory() {
  memory.clear();
  inFlight.clear();
}

// ---------- MongoDB layer (shared by all instances) ----------
const dbReady = () => mongoose.connection.readyState === 1;

async function dbGet(key: string): Promise<string | undefined> {
  if (!dbReady()) return undefined;
  try {
    const hit = await ApiCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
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
 * Takes the cross-instance lock for one request. Atomic: the unique `key` index
 * lets only one instance insert the lock; an expired lock (its holder died) can
 * be taken over. Returns false when another instance holds a live lock.
 */
async function tryLock(lockKey: string): Promise<boolean> {
  const now = Date.now();
  try {
    const r = await ApiCache.updateOne(
      { key: lockKey, expiresAt: { $lte: new Date(now) } },
      { $set: { provider: 'serpapi-lock', body: '{}', expiresAt: new Date(now + serpTuning.lockTtlMs) } },
      { upsert: true },
    );
    return r.upsertedCount === 1 || r.modifiedCount === 1;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false; // someone else holds it
    logger.warn(`SerpApi lock failed, continuing without it: ${(err as Error).message}`);
    return true;
  }
}

async function unlock(lockKey: string) {
  await ApiCache.deleteOne({ key: lockKey, provider: 'serpapi-lock' }).catch(() => undefined);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** At most this many SerpApi calls run at once per instance (the providers fan out in parallel). */
const upstream = pLimit(4);

async function fetchFromSerpApi<T>(params: SerpParams, http: HttpClient): Promise<{ body: string; data: T }> {
  const qs = new URLSearchParams();
  for (const [k, v] of normalizeSerpParams(params)) qs.set(k, v);
  qs.set('api_key', env.SERPAPI_API_KEY);
  // No in-memory caching in the HTTP client: this module caches only valid answers.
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

/**
 * Calls SerpApi with these parameters, answering from the cache when the same
 * request was made within SERPAPI_CACHE_TTL_HOURS. "No results" is a valid,
 * cached answer (its `error` field says so); quota, key and network problems
 * throw an UpstreamError so the caller can report them and fall back.
 */
export async function serpSearch<T extends { error?: string }>(params: SerpParams, http: HttpClient): Promise<T> {
  if (!env.SERPAPI_API_KEY) throw new UpstreamError('SERPAPI_API_KEY is not set', 'auth');
  const key = serpCacheKey(params);

  const mem = memoryGet(key);
  if (mem) return JSON.parse(mem) as T;
  // The same request is already running in this instance: share its result.
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;

  const work = (async (): Promise<T> => {
    const cached = await dbGet(key);
    if (cached) {
      memorySet(key, cached);
      return JSON.parse(cached) as T;
    }
    const lockKey = `lock:${key}`;
    let locked = !dbReady() || (await tryLock(lockKey));
    if (!locked) {
      // Another instance is making this exact request: wait for its answer instead of paying twice.
      const until = Date.now() + serpTuning.lockWaitMs;
      while (Date.now() < until) {
        await sleep(serpTuning.lockPollMs);
        const shared = await dbGet(key);
        if (shared) {
          memorySet(key, shared);
          return JSON.parse(shared) as T;
        }
        // The holder finished without caching (its request failed) or its lock expired: take over.
        if (await tryLock(lockKey)) {
          locked = true;
          break;
        }
      }
      if (!locked) logger.warn('SerpApi: another instance is still busy with this request; making it here as well');
    }
    try {
      const { body, data } = await upstream(() => fetchFromSerpApi<T>(params, http));
      memorySet(key, body);
      await dbSet(key, params, body);
      return data;
    } finally {
      if (locked && dbReady()) await unlock(lockKey);
    }
  })();

  inFlight.set(key, work);
  try {
    return await work;
  } finally {
    inFlight.delete(key);
  }
}
