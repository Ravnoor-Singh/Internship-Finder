import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { ApiCache } from '../../models/ApiCache.js';
import { UpstreamError, type HttpClient } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';

/** How long a SerpApi response is reused. The plan has a monthly search quota. */
export const SERPAPI_CACHE_TTL_SEC = 6 * 3600;

export type SerpParams = Record<string, string | number | undefined>;

/** A stable cache key for a request: the parameters, sorted, without the API key. */
export function serpCacheKey(params: SerpParams): string {
  const clean = Object.entries(params)
    .filter(([k, v]) => k !== 'api_key' && v !== undefined && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  return `serpapi:${crypto.createHash('sha256').update(JSON.stringify(clean)).digest('hex').slice(0, 40)}`;
}

const dbReady = () => mongoose.connection.readyState === 1;

/**
 * Calls SerpApi, answering from the MongoDB cache when the same request was made
 * within the last 6 hours. Identical requests from different boards (for example
 * one Google Jobs query whose results are split across several boards) share one
 * cached response, so they cost one search. "No results" answers are cached too.
 * Quota and key problems throw an UpstreamError so the caller can fall back.
 */
export async function serpSearch<T extends { error?: string }>(params: SerpParams, http: HttpClient): Promise<T> {
  const key = serpCacheKey(params);
  if (dbReady()) {
    try {
      const hit = await ApiCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
      if (hit) return JSON.parse(hit.body) as T;
    } catch (err) {
      logger.warn(`SerpApi cache read failed: ${(err as Error).message}`);
    }
  }

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
  qs.set('api_key', env.SERPAPI_API_KEY);
  // The in-memory cache also covers a run without a database (tests, scripts).
  const data = await http.getJson<T>(`https://serpapi.com/search.json?${qs}`, { cacheTtlSec: SERPAPI_CACHE_TTL_SEC, timeoutMs: 30000 });

  if (data.error) {
    if (/hasn't returned any results|no results/i.test(data.error)) {
      // An empty answer is a valid answer: cache it so it is not paid for again.
    } else if (/run out of searches|exceeded|limit|quota|upgrade/i.test(data.error)) {
      throw new UpstreamError('SerpApi search quota used up', 'rate_limit', 429);
    } else if (/api key|api_key|unauthori[sz]ed|invalid key/i.test(data.error)) {
      throw new UpstreamError('SerpApi rejected the API key', 'auth', 401);
    } else {
      throw new UpstreamError(`SerpApi: ${data.error.slice(0, 160)}`, 'http', 502);
    }
  }

  if (dbReady()) {
    const label = `${params.engine ?? ''}: ${String(params.q ?? '').slice(0, 200)}${params.location ? ` @ ${params.location}` : ''}`;
    await ApiCache.updateOne(
      { key },
      { $set: { provider: 'serpapi', label, body: JSON.stringify(data), expiresAt: new Date(Date.now() + SERPAPI_CACHE_TTL_SEC * 1000) } },
      { upsert: true },
    ).catch((err) => logger.warn(`SerpApi cache write failed: ${(err as Error).message}`));
  }
  return data;
}
