/**
 * Speed and resilience of a search with sources of very different latency.
 * Providers are local fakes with fixed delays; timings are printed for docs/SEARCH_ENGINE.md.
 */
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { ApiCache, Job, JobIdentity, JobMatch, JobSource, SearchHistory } from '../src/models/index.js';
import { htmlToText } from '../src/utils/text.js';
import { UpstreamError } from '../src/utils/http.js';
import { createSharedCache } from '../src/services/sharedCache.js';
import { identityKeys, normaliseRaw, upsertJob, upsertJobs, upsertJobAsSeparateInstance } from '../src/services/jobStore.js';
import { inferDuration, parseStipend } from '../src/utils/jobParse.js';
import { startSearch } from '../src/services/searchService.js';
import { setRatesForTest } from '../src/services/fxService.js';
import { ADAPTERS } from '../src/integrations/sources/index.js';
import type { RawJob, SourceAdapter } from '../src/integrations/sources/types.js';
import { clearDb, newUser, startDb, stopDb, waitFor } from './helpers.js';

beforeAll(async () => {
  await startDb();
  setRatesForTest({ USD: 1, INR: 93 });
  await Promise.all([ApiCache.init(), JobIdentity.init(), JobMatch.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listing = (source: string, i: number, over: Partial<RawJob> = {}): RawJob => ({
  externalId: `${source}-${i}`,
  title: 'Frontend Developer Intern',
  company: `${source} Co ${i}`,
  applyUrl: `https://${source}.example/jobs/${i}`,
  description: 'React internship.',
  countries: ['India'],
  location: 'India',
  workMode: 'remote',
  remoteScope: 'restricted',
  isInternship: true,
  employmentType: 'internship',
  experienceLevel: 'internship',
  postedAt: new Date(),
  ...over,
});

/** Replaces the real sources with fakes for one test. */
async function withSources<T>(fakes: Record<string, { delayMs?: number; jobs?: RawJob[]; error?: Error; mode?: 'api' | 'scrape'; onCall?: () => void }>, run: () => Promise<T>): Promise<T> {
  const saved = ADAPTERS.splice(0);
  ADAPTERS.push(
    ...Object.entries(fakes).map(
      ([key, f]): SourceAdapter => ({
        key, name: key, homepage: `https://${key}.example/`, mode: f.mode ?? 'api', description: '', accessNotes: '', regions: [], isConfigured: () => true,
        async search() {
          f.onCall?.();
          await sleep(f.delayMs ?? 0);
          if (f.error) throw f.error;
          return f.jobs ?? [];
        },
      }),
    ),
  );
  try {
    return await run();
  } finally {
    ADAPTERS.splice(0, ADAPTERS.length, ...saved);
  }
}

const http = { getJson: async () => ({}), getText: async () => '', postJson: async () => ({}) } as never;
async function begin(roles = ['Frontend Developer Intern']) {
  const { agent, id } = await newUser();
  const t0 = Date.now();
  const h = await startSearch(new mongoose.Types.ObjectId(id), { roles }, { http });
  const state = () => SearchHistory.findById(h._id).lean();
  return { agent, id, t0, search: String(h._id), state, done: () => waitFor(async () => { const s = await state(); return s?.status === 'completed' ? s : null; }) };
}
const statusOf = (h: { sources: { key?: string | null; status?: string | null }[] }, key: string) => h.sources.find((s) => s.key === key)?.status;

describe('fast results never wait for slow sources', () => {
  it('shows recent listings, then the fast source, while a slow one is still running', async () => {
    await upsertJobs(Array.from({ length: 5 }, (_, i) => listing('fast', 100 + i)), 'fast', 'fast');
    await withSources({ fast: { delayMs: 300, jobs: Array.from({ length: 10 }, (_, i) => listing('fast', i)) }, slow: { delayMs: 2500, mode: 'scrape', jobs: [listing('slow', 1)] } }, async () => {
      const s = await begin();
      const first = await waitFor(async () => { const h = await s.state(); return h!.totals!.relevant ? h : null; });
      const cachedMs = Date.now() - s.t0;
      expect(first.totals).toMatchObject({ cached: 5, relevant: 5 });
      expect(first.status).toBe('running');
      const second = await waitFor(async () => { const h = await s.state(); return statusOf(h!, 'fast') === 'ok' ? h : null; });
      const freshMs = Date.now() - s.t0;
      expect(statusOf(second, 'slow')).toBe('running');
      // The API already serves the merged list while the search runs.
      const page = await s.agent.get(`/api/matches?search=${s.search}`).expect(200);
      expect(page.body.total).toBe(15);
      const end = await s.done();
      const totalMs = Date.now() - s.t0;
      expect(end.totals).toMatchObject({ unique: 16, relevant: 16, newMatches: 16 });
      expect(freshMs).toBeLessThan(2000);
      expect(totalMs).toBeGreaterThanOrEqual(2500);
      console.log('SPEED', JSON.stringify({ cachedMs, firstFreshMs: freshMs, totalMs }));
    });
  });

  it('keeps every other result when a source fails, and ends cleanly', async () => {
    await withSources({ good: { jobs: [listing('good', 1)] }, bad: { error: new UpstreamError('HTTP 503', 'server', 503) } }, async () => {
      const end = await (await begin()).done();
      expect([statusOf(end, 'good'), statusOf(end, 'bad')]).toEqual(['ok', 'error']);
      expect(end.totals!.relevant).toBe(1);
    });
  });

  it('pauses a source after repeated failures, then tries it again', async () => {
    let calls = 0;
    await withSources({ flaky: { onCall: () => calls++, jobs: [listing('flaky', 1)] } }, async () => {
      await JobSource.create({ key: 'flaky', name: 'flaky', lastStatus: 'error', lastError: 'boom', consecutiveFailures: 3, lastRunAt: new Date() });
      const end = await (await begin()).done();
      expect(calls).toBe(0);
      expect(end.sources[0]).toMatchObject({ status: 'skipped', error: expect.stringMatching(/Paused/) });
      await JobSource.updateOne({ key: 'flaky' }, { lastRunAt: new Date(Date.now() - 20 * 60_000) });
      expect(statusOf(await (await begin()).done(), 'flaky')).toBe('ok');
    });
  });

  it('offers only recent, open listings that fit, never someone\'s private import', async () => {
    const day = 86400e3;
    await upsertJobs([listing('a', 1), listing('a', 2, { deadline: new Date(Date.now() - day) }), listing('a', 3, { title: 'Chef Intern' }), listing('a', 4, { countries: ['Germany'], location: 'Germany' }), listing('a', 5)], 'a', 'a');
    await Job.updateOne({ company: 'a Co 5' }, { lastSeenAt: new Date(Date.now() - 30 * day) });
    const other = await newUser();
    await other.agent.post('/api/jobs/import').send({ url: 'https://p.example/1', title: 'Frontend Developer Intern', company: 'Private', location: 'India', workMode: 'remote' }).expect(201);
    await withSources({ a: {} }, async () => {
      const { id, done } = await begin();
      expect((await done()).totals!.cached).toBe(1);
      const jobs = await Job.find({ _id: { $in: (await JobMatch.find({ user: id }).lean()).map((m) => m.job) } }).lean();
      expect(jobs.map((j) => j.company)).toEqual(['a Co 1']);
    });
  });
});

describe('storing many listings at once', () => {
  it('needs a handful of database commands, not several per listing', async () => {
    const jobs = Array.from({ length: 800 }, (_, i) => listing('bulk', i));
    let commands = 0;
    mongoose.set('debug', () => commands++);
    try {
      const t0 = Date.now();
      expect(await upsertJobs(jobs, 'bulk', 'Bulk')).toHaveLength(800);
      const first = commands;
      const againAt = Date.now();
      await upsertJobs(jobs, 'bulk', 'Bulk');
      console.log('BULK', JSON.stringify({ listings: 800, firstCommands: first, firstMs: againAt - t0, againCommands: commands - first, againMs: Date.now() - againAt }));
      expect(first).toBeLessThan(12);
      expect(commands - first).toBeLessThan(12);
    } finally {
      mongoose.set('debug', false);
    }
    expect(await Job.countDocuments()).toBe(800);
    expect(await JobIdentity.countDocuments({ state: 'bound' })).toBe(1600);
  });

  it('merges exactly as one-by-one storing does', async () => {
    const text = 'We build dashboards with React and TypeScript for thousands of customers every day. '.repeat(4);
    const batch = [
      listing('s', 1, { description: text }),
      listing('s', 1, { description: text }), // the same listing twice
      listing('s', 2, { company: 's Co 1', description: text, applyUrl: 'https://other-board.example/9' }), // same posting, another site
      listing('s', 3, { company: 's Co 1', location: 'Germany', applyUrl: 'https://third.example/3' }), // same title, another place
      listing('s', 4, { applyUrl: 'javascript:alert(1)' }),
      listing('s', 5, { title: ' ' }),
    ];
    const snapshot = async () => (await Job.find().sort({ applyUrl: 1 }).lean()).map((j) => [j.applyUrl, j.sources.length, j.location]);
    for (const j of batch) await upsertJob(j, 's', 'S');
    const single = await snapshot();
    await clearDb();
    await upsertJobs(batch, 's', 'S');
    expect(await snapshot()).toEqual(single);
    expect(single).toHaveLength(2);
  });

  it('adds a second source to a known job, and leaves private imports alone', async () => {
    const [id] = await upsertJobs([listing('one', 1)], 'one', 'One');
    const [same] = await upsertJobs([listing('one', 1, { externalId: 'two-1', deadline: new Date(Date.now() + 86400e3) })], 'two', 'Two');
    expect(same).toBe(id);
    expect(await Job.findById(id).lean()).toMatchObject({ sources: [{ source: 'one' }, { source: 'two' }], deadline: expect.any(Date) });
  });

  it('stores one job when two instances deliver the same listings at the same moment', async () => {
    const jobs = Array.from({ length: 30 }, (_, i) => listing('race', i));
    await Promise.all([upsertJobs(jobs, 'race', 'Race'), ...jobs.map((j) => upsertJobAsSeparateInstance(j, 'race', 'Race'))]);
    expect(await Job.countDocuments()).toBe(30);
    expect(await JobIdentity.countDocuments({ state: 'pending' })).toBe(0);
  });

  it('adds a new source once when two instances deliver it at the same moment', async () => {
    const at = (s: string) => listing(s, 1, { company: 'Acme', location: 'Pune, India' });
    for (let i = 0; i < 15; i++) {
      await clearDb();
      await upsertJobs([at('a')], 'a', 'A');
      await Promise.all([upsertJobs([at('b')], 'b', 'B'), upsertJobAsSeparateInstance(at('b'), 'b', 'B')]);
      expect((await Job.find().lean()).map((j) => j.sources.map((s) => s.source))).toEqual([['a', 'b']]);
    }
  });

  it('still saves an update when another instance changed the job meanwhile', async () => {
    const at = (s: string, over = {}) => listing(s, 1, { company: 'Acme', location: 'Pune, India', ...over });
    await upsertJobs([at('a')], 'a', 'A');
    await upsertJobs([at('b')], 'b', 'B');
    const bulkSave = Job.bulkSave;
    Job.bulkSave = async function (this: typeof Job, ...args: Parameters<typeof bulkSave>) {
      await Job.collection.updateMany({}, { $inc: { __v: 1 } });
      return bulkSave.apply(this, args);
    } as typeof bulkSave;
    try {
      await upsertJobs([at('b', { deadline: new Date('2030-01-01') })], 'b', 'B');
    } finally {
      Job.bulkSave = bulkSave;
    }
    expect((await Job.findOne().lean())!.deadline).toEqual(new Date('2030-01-01'));
  });

  it('survives absurdly nested HTML', () => {
    const nested = `<p>React internship</p>${'<div>'.repeat(50_000)}x${'</div>'.repeat(50_000)}`;
    expect(htmlToText(nested)).toContain('React internship');
  });

  it('is not slowed down by a listing with an absurdly long number', () => {
    const t0 = Date.now();
    normaliseRaw(listing('x', 1, { description: `stipend ${'1'.repeat(20_000)}a`, location: '1'.repeat(20_000) }), 'x', 'X');
    parseStipend(`stipend ${'1'.repeat(20_000)}a`);
    inferDuration(`${'1'.repeat(20_000)}a`);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('waits for a listing another instance has claimed but not stored yet', async () => {
    const raw = listing('busy', 1);
    const [key] = identityKeys(normaliseRaw(raw, 'busy', 'Busy'));
    const jobId = new mongoose.Types.ObjectId();
    await JobIdentity.create({ key, job: jobId, state: 'pending', claimedAt: new Date() });
    const storing = upsertJobs([raw, listing('busy', 2)], 'busy', 'Busy');
    await sleep(120);
    const { sourceRef, ...fields } = normaliseRaw(raw, 'busy', 'Busy');
    await Job.create({ _id: jobId, ...fields, sources: [sourceRef] });
    expect(await storing).toContain(String(jobId));
    expect(await Job.countDocuments()).toBe(2);
  });
});

describe('responses shared between instances', () => {
  const fast = { pollMinMs: 20, pollMaxMs: 60, waitMs: 3000 };
  const loader = (delayMs = 0, body = 'ünï') => {
    const l = { calls: 0, load: async () => { l.calls++; await sleep(delayMs); return body; } };
    return l;
  };

  it('asks the provider once for many simultaneous requests in several instances, then reuses the answer', async () => {
    const l = loader(150);
    const instances = Array.from({ length: 6 }, () => createSharedCache(fast));
    const all = await Promise.all(instances.flatMap((c) => [c.get('k', 'p', 60, l.load), c.get('k', 'p', 60, l.load)]));
    expect(new Set(all)).toEqual(new Set(['ünï']));
    expect(l.calls).toBe(1);
    await createSharedCache(fast).get('k', 'p', 60, l.load);
    expect(l.calls).toBe(1);
    await createSharedCache(fast).get('other', 'p', 60, l.load);
    expect(l.calls).toBe(2);
    expect(await ApiCache.countDocuments({ provider: 'lock' })).toBe(0);
    await ApiCache.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
    await createSharedCache(fast).get('k', 'p', 60, l.load);
    expect(l.calls).toBe(3);
  });

  it('never stores a failure, and lets the next request try again', async () => {
    const c = createSharedCache(fast);
    await expect(c.get('k', 'p', 60, async () => { throw new UpstreamError('HTTP 503', 'server', 503); })).rejects.toMatchObject({ kind: 'server' });
    expect(await ApiCache.countDocuments()).toBe(0);
    expect(await c.get('k', 'p', 60, async () => 'ok')).toBe('ok');
  });

  it('renews its lease while a slow request runs, and takes over the lease of an instance that died', async () => {
    const slow = loader(500);
    const tuning = { ...fast, leaseMs: 150, renewEveryMs: 40 };
    await Promise.all([createSharedCache(tuning).get('slow', 'p', 60, slow.load), sleep(250).then(() => createSharedCache(tuning).get('slow', 'p', 60, slow.load))]);
    expect(slow.calls).toBe(1);
    const l = loader();
    const c = createSharedCache(fast);
    await c.get('dead', 'p', 60, l.load);
    const { key } = (await ApiCache.findOne({ provider: 'p' }).sort({ createdAt: -1 }).lean())!;
    await ApiCache.deleteOne({ key });
    await ApiCache.create({ key: `lock:${key}`, provider: 'lock', body: '-', owner: 'dead', expiresAt: new Date(Date.now() - 1000) });
    await c.get('dead', 'p', 60, l.load);
    expect(l.calls).toBe(2);
  });

  it('gives up waiting with a clear error, without touching the other instance\'s lease', async () => {
    const c = createSharedCache({ ...fast, waitMs: 200 });
    await c.get('stuck', 'p', 60, async () => 'x');
    const { key } = (await ApiCache.findOne().lean())!;
    await ApiCache.deleteOne({ key });
    await ApiCache.create({ key: `lock:${key}`, provider: 'lock', body: '-', owner: 'busy', expiresAt: new Date(Date.now() + 60_000) });
    await expect(c.get('stuck', 'p', 60, async () => 'x')).rejects.toMatchObject({ kind: 'timeout' });
    expect((await ApiCache.findOne({ key: `lock:${key}` }).lean())?.owner).toBe('busy');
  });
});

describe('sources read by the Scrapling service', () => {
  const saved = { ...env };
  afterAll(() => Object.assign(env, saved));
  const on = () => Object.assign(env, { SCRAPLING_SERVICE_URL: 'https://scraper.example', SCRAPLING_SERVICE_TOKEN: 'secret-token' });
  const query = async () => (await import('../src/services/queryBuilder.js')).buildSearchQuery({ roles: ['Python Developer Intern'], skills: ['React'], countries: ['India'], cities: [], workModes: ['remote'], remoteWorldwide: true, internshipTypes: ['internship'], experienceLevels: ['internship'], datePostedWithinDays: 30 });

  it('maps listings into the app\'s format without guessing, and sends no search terms', async () => {
    on();
    const { scrapedSources } = await import('../src/integrations/sources/scrapling.js');
    const sent: unknown[] = [];
    const reply = { ok: true, jobs: [
      { externalId: '8228', title: 'Software Developer Intern (Python)', company: 'Initech', location: 'Hyderabad, Telangana, India', description: '6-month internship.\nStipend: Rs 12,000/month for 6 months.\nFounded in 1999.', postedAt: '2026-11-23T14:04:36Z', applyUrl: 'https://www.python.org/jobs/8228/' },
      { externalId: '9', title: 'Python Intern', company: 'Globex', location: 'Anywhere', description: 'Founded in 1999.', applyUrl: 'https://www.python.org/jobs/9/' },
      { externalId: '10', title: 'Pastry Chef Intern', company: 'Cakes', location: 'Pune', applyUrl: 'https://www.python.org/jobs/10/' },
    ] };
    const jobs = await scrapedSources[1].search!(await query(), { http: { postJson: async (...a: unknown[]) => { sent.push(a); return reply; } } as never });
    expect(jobs.map((j) => j.title)).toEqual(['Software Developer Intern (Python)', 'Python Intern']);
    expect(jobs[0]).toMatchObject({ countries: ['India'], isInternship: true, stipend: { min: 12000, max: 12000, currency: 'INR', period: 'month' }, applyUrl: 'https://www.python.org/jobs/8228/' });
    expect(jobs[1]).toMatchObject({ workMode: 'remote', remoteScope: 'worldwide', stipend: { disclosed: false }, postedAt: undefined, deadline: undefined });
    const [url, body, opts] = sent[0] as [string, object, { headers: Record<string, string> }];
    expect(url).toBe('https://scraper.example/v1/scrape/pythonorg');
    expect(body).toEqual({ maxAgeDays: 30, limit: 100 });
    expect(opts.headers.Authorization).toBe('Bearer secret-token');
  });

  it('turns each refusal into an honest status', async () => {
    on();
    const { scrapedSources: [hasjob] } = await import('../src/integrations/sources/scrapling.js');
    const { testSource, sourceStatus } = await import('../src/services/sourceHealth.js');
    const answer = (code: string) => testSource(hasjob, { http: { postJson: async () => ({ ok: false, error: { code, message: 'hasjob.co said no' } }) } as never });
    expect((await answer('not_permitted')).status).toBe('not_permitted');
    expect((await answer('blocked')).status).toBe('not_permitted');
    expect((await answer('structure_changed')).status).toBe('structure_changed');
    expect((await answer('rate_limited')).status).toBe('rate_limited');
    Object.assign(env, { SCRAPLING_SERVICE_URL: '', SCRAPLING_SERVICE_TOKEN: '' });
    expect(sourceStatus(hasjob)).toMatchObject({ status: 'needs_key' });
  });
});

describe('testing source connections', () => {
  const saved = { ...env };
  afterAll(() => Object.assign(env, saved));
  const load = async () => ({ ...(await import('../src/services/sourceHealth.js')), hasjob: (await import('../src/integrations/sources/scrapling.js')).scrapedSources[0], ...(await import('../src/controllers/searchController.js')) });
  const scraper = (reply: unknown) => {
    Object.assign(env, { SCRAPLING_SERVICE_URL: 'https://scraper.example', SCRAPLING_SERVICE_TOKEN: 'secret-token' });
    const urls: string[] = [];
    return { urls, http: { postJson: async (url: string) => { urls.push(url); if (reply instanceof Error) throw reply; return reply; } } as never };
  };
  const intern = { externalId: '1', title: 'Software Engineer Intern', company: 'Initech', location: 'Pune', applyUrl: 'https://hasjob.co/initech/1' };
  const adapter = (jobs: RawJob[]): SourceAdapter => ({ key: 'fake', name: 'Fake', homepage: 'https://fake.example/', mode: 'api', description: '', accessNotes: '', regions: [], isConfigured: () => true, search: async () => jobs });

  it('reports what the scraping service really returned, and stores the health but no listing', async () => {
    const { testSource, hasjob } = await load();
    const readAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const { http, urls } = scraper({ ok: true, cached: true, partial: true, checkedAt: readAt, jobs: [intern, { ...intern, externalId: '2', title: 'Pastry Chef Intern' }] });
    const r = await testSource(hasjob, { http });
    expect(urls).toEqual(['https://scraper.example/v1/scrape/hasjob']);
    expect(r).toMatchObject({ status: 'searchable', count: 1, parsed: 2, internships: 1, cached: true, partial: true, readAt });
    expect(r.samples).toEqual([{ title: 'Software Engineer Intern', company: 'Initech', location: 'Pune', applyUrl: 'https://hasjob.co/initech/1' }]);
    expect(Date.parse(r.checkedAt)).toBeGreaterThan(Date.now() - 10_000);
    const h = await JobSource.findOne({ key: 'hasjob' }).lean();
    expect(h).toMatchObject({ lastCount: 1, lastInternships: 1, lastCached: true, lastPartial: true, lastTrigger: 'test' });
    expect(h!.lastFetchedAt!.toISOString()).toBe(readAt); // a reused answer is not newer than it is
    expect(await Job.countDocuments()).toBe(0);
  });

  it('calls an empty answer connected, but never searchable', async () => {
    const { testSource, hasjob } = await load();
    expect(await testSource(hasjob, scraper({ ok: true, jobs: [] }))).toMatchObject({ status: 'no_results', count: 0, parsed: 0, samples: [] });
  });

  it('names a timeout, and says when the service is not set up without revealing its settings', async () => {
    const { testSource, hasjob } = await load();
    const slow = await testSource(hasjob, scraper(new UpstreamError('scraper.example did not answer in time', 'timeout')));
    expect(slow).toMatchObject({ status: 'error', errorCode: 'timeout', error: 'the scraping service did not answer in time. Usually temporary.', samples: [] });
    const off = scraper({ ok: true, jobs: [intern] });
    env.SCRAPLING_SERVICE_TOKEN = '';
    const r = await testSource(hasjob, off);
    expect(r).toMatchObject({ status: 'needs_key', count: 0 });
    expect(r.note).toContain('SCRAPLING_SERVICE_TOKEN');
    expect(JSON.stringify(r)).not.toMatch(/secret-token|scraper\.example/);
    expect(off.urls).toEqual([]);
  });

  it('counts only usable, open listings, and calls unreadable ones a changed structure', async () => {
    const { testSource } = await load();
    const r = await testSource(adapter([listing('a', 1), listing('a', 2, { applyUrl: 'javascript:alert(1)' }), listing('a', 3, { company: ' ' }), listing('a', 4, { deadline: new Date(Date.now() - 86400e3) })]), { http: {} as never });
    expect(r).toMatchObject({ status: 'searchable', count: 1, cached: false, partial: false });
    expect(await testSource(adapter([listing('a', 1, { applyUrl: '' })]), { http: {} as never })).toMatchObject({ status: 'structure_changed', errorCode: 'structure_changed', count: 0 });
    // Only expired listings: the source works, there is just nothing open.
    expect(await testSource(adapter([listing('a', 4, { deadline: new Date(Date.now() - 86400e3) })]), { http: {} as never })).toMatchObject({ status: 'no_results' });
  });

  it('a search judges listings like a test does', async () => {
    await withSources({ broken: { jobs: [listing('broken', 1, { applyUrl: '' })] }, mixed: { jobs: [listing('mixed', 1), listing('mixed', 2, { deadline: new Date(Date.now() - 86400e3) })] } }, async () => {
      await (await begin()).done();
      expect(await JobSource.findOne({ key: 'broken' }).lean()).toMatchObject({ lastStatus: 'error', lastErrorKind: 'structure_changed' });
      expect(await JobSource.findOne({ key: 'mixed' }).lean()).toMatchObject({ lastStatus: 'ok', lastCount: 1 });
      expect(await Job.countDocuments()).toBe(1);
    });
  });

  it('notices when the shared cache answered instead of the provider', async () => {
    const { observeAnswer } = await load();
    const { http } = await import('../src/utils/http.js');
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]'));
    try {
      const ask = async () => {
        const seen = observeAnswer({ http });
        await seen.ctx.http.getJson('https://provider.example/list', { cacheTtlSec: 60 });
        return seen.info().cached;
      };
      expect([await ask(), await ask()]).toEqual([false, true]);
      expect(network).toHaveBeenCalledTimes(1);
    } finally {
      network.mockRestore();
    }
  });

  it('refreshes three sources at a time, and one failure does not hide the others', async () => {
    const { testAllSources } = await load();
    let active = 0;
    let most = 0;
    const busy = { delayMs: 40, onCall: () => { most = Math.max(most, ++active); setTimeout(() => active--, 35); } };
    await withSources({ a: { ...busy, jobs: [listing('a', 1)] }, b: { ...busy, jobs: [] }, c: { ...busy, error: new UpstreamError('down', 'server', 503) }, d: { ...busy, jobs: [listing('d', 1)] }, e: { ...busy, jobs: [] } }, async () => {
      ADAPTERS.push({ ...adapter([]), key: 'link', mode: 'external', search: () => { throw new Error('a link-only site was contacted'); } }, { ...adapter([]), key: 'unset', isConfigured: () => false, requiresCredentials: ['SOME_KEY'] });
      let body: { results: { key: string }[]; summary: object } | undefined;
      await testAllSources({} as never, { json: (b: never) => (body = b) } as never);
      expect(body!.summary).toEqual({ withListings: 2, empty: 2, failed: 1, needsConfiguration: 1, policyOnly: 1 });
      expect(body!.results.map((r) => r.key)).toEqual(['a', 'b', 'c', 'd', 'e', 'unset']);
    });
    expect(most).toBe(3);
  });

  it('a scheduled search stores each scraped listing once and never asks a link-only site', async () => {
    const userId = new mongoose.Types.ObjectId((await newUser()).id);
    await withSources({ board: { mode: 'scrape', jobs: [listing('board', 1)] } }, async () => {
      const contacted = vi.fn();
      ADAPTERS.push({ ...adapter([]), key: 'link', mode: 'external', search: async () => { contacted(); return []; } });
      for (let i = 0; i < 2; i++) {
        const h = await startSearch(userId, { trigger: 'scheduled', roles: ['Frontend Developer Intern'] }, { http });
        await waitFor(async () => (await SearchHistory.findById(h._id).lean())?.status === 'completed');
      }
      expect(contacted).not.toHaveBeenCalled();
      expect(await Job.countDocuments()).toBe(1);
    });
  });
});
