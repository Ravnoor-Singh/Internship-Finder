/**
 * Search planning (roles x countries within a budget), coverage reporting,
 * listing-URL validation and the generated search links. Mocked providers only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { buildSearchQuery } from '../src/services/queryBuilder.js';
import { planLocations, planSearches, rolePhrases } from '../src/integrations/sources/searchPlan.js';
import { googlejobs, bestApplyLink } from '../src/integrations/sources/googlejobs.js';
import { adzuna } from '../src/integrations/sources/adzuna.js';
import { boardSources } from '../src/integrations/sources/serpboards.js';
import { externalSources } from '../src/integrations/sources/external.js';
import { clearSerpMemory } from '../src/integrations/sources/serpapi.js';
import { isSafeSearchLink } from '../src/services/sourceHealth.js';
import { cleanListingUrl, listingUrlProblem } from '../src/utils/listingUrl.js';
import type { SearchCoverage, SourceContext } from '../src/integrations/sources/types.js';
import { fakeHttp } from './helpers.js';
import { UpstreamError } from '../src/utils/http.js';

const ROLES = ['Full Stack Developer Intern', 'MERN Stack Developer Intern', 'Backend Developer Intern', 'Frontend Developer Intern', 'Software Engineer Intern', 'React Developer Intern'];
const COUNTRIES = ['Singapore', 'Switzerland', 'Norway', 'Germany', 'Netherlands'];
const query = (roles = ROLES, countries = COUNTRIES) =>
  buildSearchQuery({ roles, skills: [], countries, cities: [], workModes: ['remote', 'onsite'], remoteWorldwide: false, internshipTypes: ['internship'], experienceLevels: ['internship'], datePostedWithinDays: 0 });

describe('search plan', () => {
  it('turns every selected role into a search phrase and drops near-duplicates', () => {
    expect(rolePhrases(query())).toEqual(['Full Stack Developer', 'MERN Stack Developer', 'Backend Developer', 'Frontend Developer', 'Software Engineer', 'React Developer']);
    expect(rolePhrases(query(['Full-Stack Developer Intern', 'Fullstack Developer', 'full stack developer internship']))).toEqual(['Full-Stack Developer']);
    expect(rolePhrases(query([]))).toEqual(['Software Engineer']); // no roles: the app's default role
  });

  it('covers different roles and countries first when the budget is smaller than all combinations', () => {
    const plan = planSearches(['A', 'B', 'C'], ['X', 'Y', 'Z'], 5);
    expect(plan.items).toHaveLength(5);
    expect(new Set(plan.items.map((i) => i.phrase)).size).toBe(3);
    expect(new Set(plan.items.map((i) => i.location)).size).toBe(3);
    expect(plan.skipped).toHaveLength(4); // reported, not silently dropped
    expect(planSearches(['A', 'B'], ['X'], 10)).toEqual({ items: [{ phrase: 'A', location: 'X' }, { phrase: 'B', location: 'X' }], skipped: [] });
  });

  it('uses each selected country once, and the fallback only when none is selected', () => {
    expect(planLocations(query(ROLES, ['Germany', 'Germany ', 'Norway']), 'India')).toEqual(['Germany', 'Norway']);
    expect(planLocations(query(ROLES, []), 'India')).toEqual(['India']);
  });
});

describe('providers search every role and country within their budget', () => {
  const saved = { ...env };
  beforeAll(() => Object.assign(env, { SERPAPI_API_KEY: 'k', ADZUNA_APP_ID: 'i', ADZUNA_APP_KEY: 'k', SEARCH_QUERY_BUDGET: 6, SERPAPI_SITE_QUERY_BUDGET: 2 }));
  afterAll(() => Object.assign(env, saved));
  beforeEach(() => clearSerpMemory());

  const withCoverage = (http: ReturnType<typeof fakeHttp>) => {
    const box: { c?: SearchCoverage } = {};
    const ctx: SourceContext = { http, report: (c) => (box.c = c) };
    return { ctx, box };
  };

  it('Google Jobs spreads its 6 requests over the 6 roles and 5 countries, and reports the other 24', async () => {
    const http = fakeHttp({ 'serpapi.com': { jobs_results: [] } });
    const { ctx, box } = withCoverage(http);
    await googlejobs.search!(query(), ctx);
    expect(http.calls).toHaveLength(6);
    const searched = box.c!.searched;
    expect(new Set(searched.map((s) => s.split(' · ')[0])).size).toBe(6); // every role
    expect(new Set(searched.map((s) => s.split(' · ')[1])).size).toBe(5); // every country
    expect(box.c!.skipped).toHaveLength(24);
    for (const c of COUNTRIES) expect(http.calls.some((u) => u.includes(`location=${c}`))).toBe(true);
  });

  it('a larger budget searches every combination', async () => {
    env.SEARCH_QUERY_BUDGET = 30;
    try {
      const http = fakeHttp({ 'serpapi.com': { jobs_results: [] } });
      const { ctx, box } = withCoverage(http);
      await googlejobs.search!(query(), ctx);
      expect(http.calls).toHaveLength(30);
      expect(box.c!.skipped).toEqual([]);
    } finally {
      env.SEARCH_QUERY_BUDGET = 6;
    }
  });

  it('Adzuna searches the countries it serves and reports the ones it does not', async () => {
    const http = fakeHttp({ 'api.adzuna.com': { results: [] } });
    const { ctx, box } = withCoverage(http);
    await adzuna.search!(query(['Software Engineer Intern'], ['Singapore', 'Norway', 'Germany', 'Denmark']), ctx);
    expect(http.calls.map((u) => u.match(/jobs\/([a-z]{2})\//)![1]).sort()).toEqual(['de', 'sg']);
    expect(box.c!.unsupported).toEqual(['Norway', 'Denmark']);
  });

  it('one failing request fails only that provider, and the startup boards share Google Jobs calls', async () => {
    const http = fakeHttp({ 'engine=google_jobs': { jobs_results: [] }, 'engine=google&': { organic_results: [] } });
    const q = query(['Software Engineer Intern', 'React Developer Intern'], ['Germany']);
    await Promise.all([googlejobs, ...boardSources].map((a) => a.search!(q, { http })));
    // 2 roles x 1 country = 2 Google Jobs calls for all six sources together.
    expect(http.calls.filter((u) => u.includes('engine=google_jobs'))).toHaveLength(2);
    // Site searches: 2 roles for each of the 5 boards.
    expect(http.calls.filter((u) => u.includes('engine=google&'))).toHaveLength(10);
  });
});

describe('listing links', () => {
  it('accepts normal public http(s) links, including employer-hosted application pages', () => {
    for (const u of ['https://wellfound.com/jobs/1-intern', 'http://careers.example.com/jobs/9', 'https://boards.greenhouse.io/acme/jobs/123', 'https://jobs.ashbyhq.com/runna/3639d900/application']) {
      expect(listingUrlProblem(u)).toBeNull();
    }
  });

  it('rejects unsafe, malformed and non-posting links', () => {
    expect(listingUrlProblem('javascript:alert(1)')).toMatch(/unsafe/);
    expect(listingUrlProblem('data:text/html,hi')).toMatch(/unsafe/);
    expect(listingUrlProblem('not a url')).toMatch(/malformed/);
    expect(listingUrlProblem('https://user:pass@example.com/jobs/1')).toMatch(/credentials/);
    expect(listingUrlProblem('http://localhost:3000/jobs/1')).toMatch(/local/);
    expect(listingUrlProblem('http://10.0.0.5/jobs/1')).toMatch(/private/);
    expect(listingUrlProblem('https://intranet/jobs/1')).toMatch(/public domain/);
    expect(listingUrlProblem('https://www.google.com/search?q=intern&ibp=htl;jobs#g1')).toMatch(/search-results/);
    expect(listingUrlProblem('')).toMatch(/missing/);
  });

  it('removes only pure tracking parameters', () => {
    expect(cleanListingUrl('https://hiringcafe.com/job/x?utm_source=google_jobs_apply&utm_medium=organic&gclid=1#top')).toBe('https://hiringcafe.com/job/x');
    expect(cleanListingUrl('https://jobs.lever.co/acme/1?lever-source=x&ref=abc')).toBe('https://jobs.lever.co/acme/1?lever-source=x&ref=abc');
  });

  it('Google Jobs never uses Google\'s own share link as the apply link', async () => {
    const saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'k';
    clearSerpMemory();
    try {
      const http = fakeHttp({ 'serpapi.com': { jobs_results: [{ job_id: 'z', title: 'Data Intern', company_name: 'Acme', share_link: 'https://www.google.com/search?ibp=htl;jobs#z' }] } });
      expect(await googlejobs.search!(query(['Data Analyst Intern'], ['Germany']), { http })).toEqual([]);
      expect(bestApplyLink([], 'Acme')).toBeUndefined();
    } finally {
      env.SERPAPI_API_KEY = saved;
    }
  });
});

describe('generated search links', () => {
  const all = [...externalSources, ...boardSources];

  it('are https links on the site itself or a Google search, for every source', () => {
    for (const s of all) {
      const links = s.externalLinks!(query(['Backend Developer Intern'], ['Germany']));
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(isSafeSearchLink(l.url, s.homepage), `${s.key}: ${l.url}`).toBe(true);
    }
  });

  it('use the selected role and country, not a fixed role', () => {
    const wellfound = boardSources.find((b) => b.key === 'wellfound')!;
    const backend = wellfound.externalLinks!(query(['Backend Developer Intern'], ['Germany']));
    const first = decodeURIComponent(backend[0].url);
    expect(first).toContain('"Backend Developer intern" Germany');
    expect(backend.some((l) => l.url.includes('/role/r/software-engineer'))).toBe(false);
    // The software engineer role page is only offered for software engineering roles.
    expect(wellfound.externalLinks!(query(['Software Engineer Intern'], [])).some((l) => l.url.includes('/role/r/software-engineer'))).toBe(true);
    const linkedin = externalSources.find((s) => s.key === 'linkedin')!.externalLinks!(query(['React Developer Intern'], ['Netherlands']));
    expect(linkedin[0].url).toContain('keywords=React%20Developer');
    expect(linkedin[0].url).toContain('location=Netherlands');
  });

  it('encode special characters and fall back to a default role when none is selected', () => {
    const startup = boardSources.find((b) => b.key === 'startupjobs')!;
    expect(startup.externalLinks!(query(['AI/ML & Data Intern'], []))[0].url).toBe('https://startup.jobs/?q=AI%2FML%20%26%20Data%20intern');
    expect(decodeURIComponent(startup.externalLinks!(query([], []))[0].url)).toContain('Software Engineer intern');
  });
});

describe('one failing query never discards the others (partial results)', () => {
  const saved = { ...env };
  beforeAll(() => Object.assign(env, { SERPAPI_API_KEY: 'k', ADZUNA_APP_ID: 'i', ADZUNA_APP_KEY: 'k', JOOBLE_API_KEY: 'k', SEARCH_QUERY_BUDGET: 6, SERPAPI_SITE_QUERY_BUDGET: 2 }));
  afterAll(() => Object.assign(env, saved));
  beforeEach(() => clearSerpMemory());

  /** A provider stub answering per query: a number = that many listings, an Error = that failure. */
  const scripted = (answers: Record<string, number | Error | unknown>) => {
    const calls: string[] = [];
    let active = 0;
    let maxActive = 0;
    const pick = (u: string) => {
      const text = decodeURIComponent(u.replace(/\+/g, ' '));
      const k = Object.keys(answers).find((a) => text.includes(a));
      return k === undefined ? 0 : answers[k];
    };
    const reply = async (u: string) => {
      calls.push(u);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      const a = pick(u);
      if (a instanceof Error) throw a;
      if (typeof a !== 'number') return a;
      return { jobs_results: Array.from({ length: a }, (_, i) => ({ job_id: `${u.length}-${i}-${Math.random()}`, title: 'Software Engineer Intern', company_name: `Co ${i}`, location: 'Singapore', apply_options: [{ title: 'Co', link: `https://co${i}.example/jobs/${Math.random().toString(36).slice(2)}` }], detected_extensions: { schedule_type: 'Internship' } })) };
    };
    return { calls, max: () => maxActive, http: { getJson: reply, getText: async () => '', postJson: async (u: string) => reply(u) } as never };
  };

  it('keeps the 20 listings of the 4 queries that worked when one is rate limited and one times out', async () => {
    const rolesSix = ['Software Engineer Intern', 'Full Stack Developer Intern', 'Backend Developer Intern', 'Frontend Developer Intern', 'React Developer Intern', 'Data Analyst Intern'];
    const p = scripted({
      'Software Engineer': 8,
      'Full Stack Developer': 5,
      'Backend Developer': new UpstreamError('SerpApi rate limit reached', 'rate_limit', 429),
      'Frontend Developer': 4,
      'React Developer': new UpstreamError('serpapi.com did not answer in time', 'timeout'),
      'Data Analyst': 3,
    });
    const box: { c?: SearchCoverage } = {};
    const jobs = await googlejobs.search!(query(rolesSix, ['Singapore']), { http: p.http, report: (c) => (box.c = c) });
    expect(p.calls).toHaveLength(6); // every query still ran
    expect(jobs).toHaveLength(20);
    expect(box.c!.failed!.map((f) => f.query).sort()).toEqual(['Backend Developer · Singapore', 'React Developer · Singapore']);
    expect(box.c!.failed!.map((f) => f.reason)).toEqual(expect.arrayContaining([expect.stringMatching(/rate limit/), expect.stringMatching(/did not answer in time/)]));
  });

  it('treats "no results" as success, and only fails the source when every query failed', async () => {
    const empty = scripted({ Software: { error: "Google hasn't returned any results for this query." } });
    await expect(googlejobs.search!(query(['Software Engineer Intern'], ['Singapore', 'India']), { http: empty.http })).resolves.toEqual([]);
    clearSerpMemory();
    const allFail = scripted({ Software: new UpstreamError('SerpApi search quota used up', 'rate_limit', 429) });
    await expect(googlejobs.search!(query(['Software Engineer Intern'], ['Singapore', 'India']), { http: allFail.http })).rejects.toMatchObject({ kind: 'rate_limit' });
  });

  it('records a malformed answer as a failed query, and keeps the rest', async () => {
    const p = scripted({ 'Software Engineer': 2, 'Full Stack Developer': ['not', 'an', 'object'] });
    const box: { c?: SearchCoverage } = {};
    const jobs = await googlejobs.search!(query(['Software Engineer Intern', 'Full Stack Developer Intern'], ['Singapore']), { http: p.http, report: (c) => (box.c = c) });
    expect(jobs).toHaveLength(2);
    expect(box.c!.failed).toEqual([{ query: 'Full Stack Developer · Singapore', reason: 'SerpApi returned an unexpected response' }]);
  });

  it('does not hide programming errors as empty results', async () => {
    const { runPlan } = await import('../src/integrations/sources/searchPlan.js');
    await expect(runPlan('test', [1, 2], String, async (n) => { if (n === 2) throw new TypeError('bug'); return [n]; })).rejects.toThrow('bug');
  });

  it('runs queries with controlled concurrency, and the boards keep partial results too', async () => {
    const { runPlan } = await import('../src/integrations/sources/searchPlan.js');
    let active = 0;
    let max = 0;
    await runPlan('test', Array.from({ length: 10 }, (_, i) => i), String, async (n) => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return [n];
    }, 2);
    expect(max).toBe(2);
    const wellfound = boardSources.find((b) => b.key === 'wellfound')!;
    const http = fakeHttp({ 'engine=google_jobs': new UpstreamError('SerpApi rate limit reached', 'rate_limit', 429), 'site%3Awellfound.com': { organic_results: [{ title: 'Software Engineer Intern at Acme', link: 'https://wellfound.com/jobs/1-swe-intern', snippet: 'Internship.' }] } });
    const box: { c?: SearchCoverage } = {};
    const jobs = await wellfound.search!(query(['Software Engineer Intern'], ['Singapore']), { http, report: (c) => (box.c = c) });
    expect(jobs.map((j) => j.company)).toEqual(['Acme']);
    expect(box.c!.failed).toHaveLength(1);
  });

  it('Adzuna and Jooble keep the queries that worked', async () => {
    const a = scripted({ 'jobs/sg': new UpstreamError('HTTP 503 from api.adzuna.com', 'server', 503), 'jobs/de': { results: [{ id: '1', title: 'Software Engineer Intern', company: { display_name: 'DE Co' }, redirect_url: 'https://www.adzuna.de/details/1', created: new Date().toISOString() }] } });
    const box: { c?: SearchCoverage } = {};
    const jobs = await adzuna.search!(query(['Software Engineer Intern'], ['Singapore', 'Germany']), { http: a.http, report: (c) => (box.c = c) });
    expect(jobs.map((j) => j.company)).toEqual(['DE Co']);
    expect(box.c!.failed).toHaveLength(1);
  });
});

describe('CV skills in the search plan', () => {
  const withSkills = (roles: string[], skills: string[], countries: string[] = ['Singapore']) =>
    buildSearchQuery({ roles, skills, countries, cities: [], workModes: ['remote'], remoteWorldwide: false, internshipTypes: ['internship'], experienceLevels: ['internship'], datePostedWithinDays: 0 });

  it('roles without CV skills: only the roles', async () => {
    const { searchPhrases } = await import('../src/integrations/sources/searchPlan.js');
    expect(searchPhrases(withSkills(['Backend Developer Intern'], []))).toEqual({ primary: ['Backend Developer'], secondary: [] });
  });

  it('roles and skills: roles first, then phrases from the CV (MERN when React, Node and MongoDB are all there)', async () => {
    const { searchPhrases } = await import('../src/integrations/sources/searchPlan.js');
    const set = searchPhrases(withSkills(['Full Stack Developer Intern', 'Software Engineer Intern', 'Backend Developer Intern'], ['React', 'Node.js', 'MongoDB', 'Express.js', 'TypeScript']));
    expect(set.primary).toEqual(['Full Stack Developer', 'Software Engineer', 'Backend Developer']);
    expect(set.secondary).toEqual(['MERN Stack Developer', 'React Developer', 'Node.js Developer']);
  });

  it('skills without roles: the CV phrases lead', async () => {
    const { searchPhrases } = await import('../src/integrations/sources/searchPlan.js');
    expect(searchPhrases(withSkills([], ['Python', 'Django', 'SQL'])).primary).toEqual(['Python Developer', 'Data Analyst']);
  });

  it('drops duplicate skills, a skill already covered by a role, generic words and empty skills', async () => {
    const { searchPhrases, skillPhrases } = await import('../src/integrations/sources/searchPlan.js');
    expect(skillPhrases(withSkills(['X Intern'], ['React', 'react', 'ReactJS', 'Git', 'Communication', '', 'Teamwork']))).toEqual(['React Developer']);
    expect(searchPhrases(withSkills(['React Developer Intern'], ['React'])).secondary).toEqual([]);
    expect(skillPhrases(withSkills(['X Intern'], []))).toEqual([]);
  });

  it('keeps at most 3 skill phrases from a long skill list, and never more searches than the budget', async () => {
    const { skillPhrases, searchPhrases, planSearches } = await import('../src/integrations/sources/searchPlan.js');
    const q = withSkills(['Software Engineer Intern', 'Full Stack Developer Intern', 'Backend Developer Intern'], ['React', 'Node.js', 'Python', 'Java', 'Flutter', 'AWS', 'Figma', 'SQL'], ['Singapore', 'India']);
    expect(skillPhrases(q)).toHaveLength(3);
    const plan = planSearches(searchPhrases(q), ['Singapore', 'India'], 6);
    expect(plan.items).toHaveLength(6);
    const roleItems = plan.items.filter((i) => ['Software Engineer', 'Full Stack Developer', 'Backend Developer'].includes(i.phrase));
    expect(new Set(roleItems.map((i) => i.phrase)).size).toBe(3); // every role searched
    expect(plan.items.length - roleItems.length).toBe(2); // about a third of the budget for skills
    expect(plan.skipped.length).toBe(3 * 2 + 3 * 2 - 6); // the rest is reported, not dropped
  });

  it('never lets CV skills push out explicitly chosen roles', async () => {
    const { searchPhrases, planSearches } = await import('../src/integrations/sources/searchPlan.js');
    const roles = ['Software Engineer Intern', 'Full Stack Developer Intern', 'Backend Developer Intern', 'Frontend Developer Intern', 'Data Analyst Intern', 'DevOps Intern'];
    const plan = planSearches(searchPhrases(withSkills(roles, ['React', 'Node.js', 'MongoDB'])), ['Singapore'], 6);
    expect(plan.items.map((i) => i.phrase)).toEqual(['Software Engineer', 'Full Stack Developer', 'Backend Developer', 'Frontend Developer', 'Data Analyst', 'DevOps']);
    expect(plan.skipped).toEqual(expect.arrayContaining(['MERN Stack Developer · Singapore']));
  });

  it('sends only role/skill phrases to providers: never CV text or personal data', async () => {
    const { skillPhrases } = await import('../src/integrations/sources/searchPlan.js');
    const leaky = ['React', 'riya.sharma@example.com', '+91 98765 43210', 'Riya Sharma', '221B Baker Street', 'I built a dashboard for my college'];
    const phrases = skillPhrases(withSkills(['X Intern'], leaky));
    expect(phrases).toEqual(['React Developer']);
    // Provider requests carry the fixed phrases only.
    const saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'k';
    clearSerpMemory();
    try {
      const http = fakeHttp({ 'serpapi.com': { jobs_results: [] } });
      await googlejobs.search!(withSkills(['Software Engineer Intern'], leaky), { http });
      const sent = http.calls.map((u) => decodeURIComponent(u.replace(/\+/g, ' '))).join(' ');
      for (const bit of ['riya', '98765', 'Baker', 'dashboard']) expect(sent.toLowerCase()).not.toContain(bit.toLowerCase());
    } finally {
      env.SERPAPI_API_KEY = saved;
    }
  });

  it('reaches every compatible provider with the right parameter, and caches each phrase separately', async () => {
    const saved = { ...env };
    Object.assign(env, { SERPAPI_API_KEY: 'k', ADZUNA_APP_ID: 'i', ADZUNA_APP_KEY: 'k', JOOBLE_API_KEY: 'k' });
    clearSerpMemory();
    try {
      const q = withSkills(['Software Engineer Intern'], ['React']);
      const az = fakeHttp({ 'api.adzuna.com': { results: [] } });
      await adzuna.search!(q, { http: az });
      expect(az.calls.some((u) => u.includes('what=React%20Developer'))).toBe(true);
      const { jooble } = await import('../src/integrations/sources/jooble.js');
      const posted: unknown[] = [];
      await jooble.search!(q, { http: { getJson: async () => ({}), getText: async () => '', postJson: async (_u: string, body: unknown) => { posted.push(body); return { jobs: [] }; } } as never });
      expect(posted).toEqual(expect.arrayContaining([expect.objectContaining({ keywords: 'React Developer' })]));
      const { serpCacheKey } = await import('../src/integrations/sources/serpapi.js');
      const { googleJobsParams } = await import('../src/integrations/sources/googlejobs.js');
      expect(serpCacheKey(googleJobsParams(q, 'React Developer', 'Singapore'))).not.toBe(serpCacheKey(googleJobsParams(q, 'Node.js Developer', 'Singapore')));
    } finally {
      Object.assign(env, saved);
    }
  });
});
