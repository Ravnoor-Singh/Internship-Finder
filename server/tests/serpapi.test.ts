/**
 * The shared SerpApi service, with a stubbed HTTP client (no real SerpApi calls).
 * Database-backed behaviour (persistent cache, cross-instance lock) is in api.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { classifySerpError, clearSerpMemory, serpCacheKey, serpSearch } from '../src/integrations/sources/serpapi.js';
import { UpstreamError, type HttpClient } from '../src/utils/http.js';

/** A fake SerpApi: answers with `reply(url)` after `delayMs`, and records every call. */
function fakeSerp(reply: (url: string) => unknown, delayMs = 0) {
  const calls: string[] = [];
  const http: HttpClient = {
    async getJson<T>(url: string) {
      calls.push(url);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      const v = reply(url);
      if (v instanceof Error) throw v;
      return v as T;
    },
    async getText() {
      throw new Error('not used');
    },
    async postJson() {
      throw new Error('not used');
    },
  };
  return { http, calls };
}

const ok = { jobs_results: [{ job_id: 'a', title: 'Software Engineer Intern' }] };
const saved = env.SERPAPI_API_KEY;
beforeAll(() => {
  env.SERPAPI_API_KEY = 'test-key-123';
});
afterAll(() => {
  env.SERPAPI_API_KEY = saved;
});
beforeEach(() => clearSerpMemory());

describe('SerpApi service', () => {
  it('refuses to call SerpApi without a key', async () => {
    const { http, calls } = fakeSerp(() => ok);
    env.SERPAPI_API_KEY = '';
    try {
      await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).rejects.toMatchObject({ kind: 'auth', message: 'SERPAPI_API_KEY is not set' });
      expect(calls).toHaveLength(0);
    } finally {
      env.SERPAPI_API_KEY = 'test-key-123';
    }
  });

  it('sends the key but never puts it in the cache key', async () => {
    const { http, calls } = fakeSerp(() => ok);
    await serpSearch({ engine: 'google_jobs', q: 'Software Engineer internship', location: 'Germany' }, http);
    expect(calls[0]).toContain('api_key=test-key-123');
    expect(calls[0]).toContain('engine=google_jobs');
    expect(serpCacheKey({ engine: 'google_jobs', q: 'x', api_key: 'test-key-123' })).not.toContain('test-key-123');
  });

  it('caches valid answers, including "no results", and reuses them', async () => {
    const { http, calls } = fakeSerp((u) => (u.includes('nothing') ? { error: "Google hasn't returned any results for this query." } : ok));
    const a = await serpSearch({ engine: 'google_jobs', q: 'React Developer internship' }, http);
    const b = await serpSearch({ engine: 'google_jobs', q: 'React Developer internship' }, http);
    expect(b).toEqual(a);
    const empty = await serpSearch({ engine: 'google', q: 'site:startup.jobs nothing' }, http);
    expect(empty.error).toMatch(/hasn't returned any results/);
    await serpSearch({ engine: 'google', q: 'site:startup.jobs nothing' }, http);
    expect(calls).toHaveLength(2);
  });

  it('classifies a bad key, a used-up quota, a rate limit and other provider errors, and never caches them', async () => {
    for (const [message, kind, text] of [
      ['Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key', 'auth', /rejected the API key/],
      ['Your account has run out of searches.', 'rate_limit', /quota used up/],
      ['Too many requests, please slow down.', 'rate_limit', /rate limit/],
      ['Unsupported `location` parameter.', 'server', /Unsupported/],
    ] as const) {
      clearSerpMemory();
      const { http, calls } = fakeSerp(() => ({ error: message }));
      await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).rejects.toMatchObject({ kind, message: expect.stringMatching(text) });
      await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).rejects.toBeInstanceOf(UpstreamError);
      expect(calls).toHaveLength(2); // not cached: the second call asked SerpApi again
    }
    expect(classifySerpError("Google hasn't returned any results for this query.")).toBeNull();
  });

  it('passes on HTTP-level failures (401, 429, timeout, network) and recovers once SerpApi answers', async () => {
    for (const err of [
      new UpstreamError('HTTP 401 from serpapi.com', 'auth', 401),
      new UpstreamError('HTTP 429 from serpapi.com', 'rate_limit', 429),
      new UpstreamError('serpapi.com did not answer in time', 'timeout'),
      new UpstreamError('Could not connect to serpapi.com', 'network'),
    ]) {
      clearSerpMemory();
      let fail = true;
      const { http } = fakeSerp(() => (fail ? err : ok));
      await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).rejects.toMatchObject({ kind: err.kind });
      fail = false;
      await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).resolves.toEqual(ok);
    }
  });

  it('rejects a response that is not a SerpApi object', async () => {
    const { http } = fakeSerp(() => ['not', 'an', 'object']);
    await expect(serpSearch({ engine: 'google_jobs', q: 'x' }, http)).rejects.toMatchObject({ kind: 'malformed' });
  });

  it('makes one SerpApi call for many identical requests running at the same time', async () => {
    const { http, calls } = fakeSerp(() => ok, 50);
    const results = await Promise.all(Array.from({ length: 10 }, () => serpSearch({ engine: 'google_jobs', q: 'Backend Developer internship', location: 'Norway' }, http)));
    expect(calls).toHaveLength(1);
    for (const r of results) expect(r).toEqual(ok);
  });

  it('shares a failure with everyone waiting on it, and lets a later request retry', async () => {
    let fail = true;
    const { http, calls } = fakeSerp(() => (fail ? new UpstreamError('Could not connect to serpapi.com', 'network') : ok), 30);
    const all = await Promise.allSettled(Array.from({ length: 5 }, () => serpSearch({ engine: 'google_jobs', q: 'retry me' }, http)));
    expect(all.every((r) => r.status === 'rejected')).toBe(true);
    expect(calls).toHaveLength(1);
    fail = false;
    await expect(serpSearch({ engine: 'google_jobs', q: 'retry me' }, http)).resolves.toEqual(ok);
    expect(calls).toHaveLength(2);
  });

  it('never merges different requests', async () => {
    const { http, calls } = fakeSerp((u) => ({ jobs_results: [{ job_id: u }] }), 20);
    const [a, b, c] = await Promise.all([
      serpSearch({ engine: 'google_jobs', q: 'MERN Stack Developer internship', location: 'Singapore' }, http),
      serpSearch({ engine: 'google_jobs', q: 'MERN Stack Developer internship', location: 'Switzerland' }, http),
      serpSearch({ engine: 'google', q: 'site:wellfound.com MERN Stack Developer intern' }, http),
    ]);
    expect(calls).toHaveLength(3);
    expect(new Set([a, b, c].map((x) => JSON.stringify(x))).size).toBe(3);
  });

  it('builds cache keys from every parameter that changes the answer, ignoring order, spacing and case of the query', () => {
    const base = serpCacheKey({ engine: 'google_jobs', q: 'React Developer internship', location: 'Germany', hl: 'en' });
    expect(serpCacheKey({ hl: 'en', location: 'Germany', q: '  react   developer INTERNSHIP ', engine: 'google_jobs' })).toBe(base);
    expect(serpCacheKey({ engine: 'google_jobs', q: 'React Developer internship', location: 'Netherlands', hl: 'en' })).not.toBe(base);
    expect(serpCacheKey({ engine: 'google', q: 'React Developer internship', location: 'Germany', hl: 'en' })).not.toBe(base);
    expect(serpCacheKey({ engine: 'google_jobs', q: 'React Developer internship', location: 'Germany', hl: 'de' })).not.toBe(base);
    expect(serpCacheKey({ engine: 'google_jobs', q: 'React Developer internship', location: 'Germany', hl: 'en', num: 20 })).not.toBe(base);
  });
});
