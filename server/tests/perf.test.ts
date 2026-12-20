/**
 * Performance and correctness of the heavy read endpoints with a realistic
 * amount of data: one user with 3,000 scored listings (descriptions of about
 * 6 kB each, like real postings). Timings are printed for the audit report;
 * the assertions check that every way of listing returns the same, correct
 * results (the optimised paths must not change what users see).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import { newUser, startDb, stopDb } from './helpers.js';
import { Job, JobMatch } from '../src/models/index.js';

const N = 3000;
let agent: Awaited<ReturnType<typeof newUser>>['agent'];

beforeAll(async () => {
  await startDb();
  const u = await newUser('Perf');
  agent = u.agent;
  const user = new mongoose.Types.ObjectId(u.id);
  const text = 'We are looking for an intern to build React and Node.js features. '.repeat(90);
  const jobs = Array.from({ length: N }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    fingerprint: `co${i % 400}|intern ${i}`,
    canonicalUrl: `https://jobs.example/${i}`,
    title: `${['Frontend', 'Backend', 'Data', 'ML'][i % 4]} Intern ${i}`,
    company: `Company ${String(i % 400).padStart(3, '0')}`,
    description: text,
    countries: [['India', 'Germany', 'United States', 'Singapore'][i % 4]],
    workMode: (['remote', 'hybrid', 'onsite', 'unknown'] as const)[i % 4],
    isInternship: i % 3 !== 0,
    skills: ['React', 'Node.js', 'Python', 'SQL'].slice(0, (i % 4) + 1),
    postedAt: new Date(Date.now() - (i % 60) * 86400e3),
    applyUrl: `https://jobs.example/${i}`,
    stipend: i % 2 ? { min: 10000 + i, max: 20000 + i, currency: 'INR', period: 'month', disclosed: true, unpaid: false } : { disclosed: false, unpaid: false, period: 'unknown' },
    sources: [{ source: ['remotive', 'himalayas', 'simplify'][i % 3], sourceName: ['Remotive', 'Himalayas', 'Simplify'][i % 3], externalId: String(i) }],
  }));
  await Job.insertMany(jobs, { ordered: false });
  await JobMatch.insertMany(
    jobs.map((j, i) => ({
      user,
      job: j._id,
      score: (i * 37) % 101,
      relevant: (i * 37) % 101 >= 50,
      excluded: i % 50 === 0,
      matchedRoles: [`${['Frontend', 'Backend', 'Data', 'ML'][i % 4]} Intern`],
      matchingSkills: ['React'],
      missingSkills: i % 2 ? ['Docker'] : ['AWS', 'Docker'],
      postedAt: j.postedAt,
      company: j.company,
      stipendMonthly: i % 2 ? 10000 + i : undefined,
    })),
  );
  await JobMatch.syncIndexes();
}, 120_000);
afterAll(async () => {
  await stopDb();
});

async function timed(path: string, runs = 5) {
  let body: unknown;
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    const r = await agent.get(path).expect(200);
    t.push(performance.now() - s);
    body = r.body;
  }
  t.sort((a, b) => a - b);
  return { ms: Math.round(t[Math.floor(runs / 2)]), body: body as Record<string, unknown> };
}

describe(`read endpoints with ${N} listings`, () => {
  it('lists matches quickly and in the right order, for every sort', async () => {
    const out: Record<string, number> = {};
    for (const sort of ['match', 'recent', 'company', 'stipend'] as const) {
      const r = await timed(`/api/matches?view=all&sort=${sort}&limit=24&page=3`);
      out[sort] = r.ms;
      const items = r.body.items as { score: number; job: { postedAt: string; company: string; description?: string }; stipendMonthly?: number }[];
      expect(items).toHaveLength(24);
      expect(items[0].job.description).toBeUndefined(); // the list never ships descriptions
      for (let i = 1; i < items.length; i++) {
        const [a, b] = [items[i - 1], items[i]];
        if (sort === 'match') expect(a.score).toBeGreaterThanOrEqual(b.score);
        if (sort === 'recent') expect(new Date(a.job.postedAt).getTime()).toBeGreaterThanOrEqual(new Date(b.job.postedAt).getTime());
        if (sort === 'company') expect(a.job.company.localeCompare(b.job.company)).toBeLessThanOrEqual(0);
        if (sort === 'stipend') expect(a.stipendMonthly ?? -1).toBeGreaterThanOrEqual(b.stipendMonthly ?? -1);
      }
      expect(r.body.total).toBe(N - N / 50);
    }
    const filtered = await timed('/api/matches?view=all&modes=remote&countries=India&limit=24');
    out.filtered = filtered.ms;
    expect((filtered.body.items as { job: { workMode: string } }[]).every((m) => m.job.workMode === 'remote')).toBe(true);
    const relevant = await timed('/api/matches?limit=24');
    out.relevant = relevant.ms;
    console.log('PERF matches (median ms):', JSON.stringify(out));
  });

  it('pages through everything without duplicates or gaps', async () => {
    const seen = new Set<string>();
    let total = 0;
    for (let page = 1; ; page++) {
      const r = await agent.get(`/api/matches?view=all&sort=recent&limit=100&page=${page}`).expect(200);
      total = r.body.total;
      for (const m of r.body.items as { _id: string }[]) seen.add(m._id);
      if (page >= r.body.pages) break;
    }
    expect(seen.size).toBe(total);
  });

  it('builds facets and the dashboard quickly', async () => {
    const f = await timed('/api/matches/facets');
    expect((f.body.countries as unknown[]).length).toBe(4);
    const d = await timed('/api/dashboard');
    const totals = d.body.totals as { discovered: number; relevant: number };
    expect(totals.discovered).toBe(N);
    expect((d.body.bySource as unknown[]).length).toBe(3);
    expect((d.body.byWorkMode as unknown[]).length).toBe(4);
    console.log('PERF facets/dashboard (median ms):', JSON.stringify({ facets: f.ms, dashboard: d.ms }));
  });
});
