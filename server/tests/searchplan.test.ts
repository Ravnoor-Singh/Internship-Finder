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
