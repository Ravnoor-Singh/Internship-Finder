/**
 * Adapter tests use MOCKED provider responses (see fixtures.ts). They check
 * field mapping and filtering only – they are not real search results.
 * Live checks against the real APIs are in scripts/live-sources.ts.
 */
import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { remotive } from '../src/integrations/sources/remotive.js';
import { remoteok } from '../src/integrations/sources/remoteok.js';
import { himalayas } from '../src/integrations/sources/himalayas.js';
import { weworkremotely } from '../src/integrations/sources/weworkremotely.js';
import { simplify } from '../src/integrations/sources/simplify.js';
import { googlejobs } from '../src/integrations/sources/googlejobs.js';
import { adzuna } from '../src/integrations/sources/adzuna.js';
import { jooble } from '../src/integrations/sources/jooble.js';
import { externalSources } from '../src/integrations/sources/external.js';
import { boardSources, namesPastSeason, parseResultTitle } from '../src/integrations/sources/serpboards.js';
import { clearSerpMemory } from '../src/integrations/sources/serpapi.js';
import { ADAPTERS } from '../src/integrations/sources/index.js';
import { buildSearchQuery } from '../src/services/queryBuilder.js';
import { env } from '../src/config/env.js';
import * as fx from './fixtures.js';
import { fakeHttp } from './helpers.js';

const q = buildSearchQuery({
  roles: ['Full Stack Developer Intern', 'Software Engineer Intern'],
  skills: ['React', 'Node.js', 'MongoDB', 'TypeScript', 'Python'],
  countries: ['India'],
  cities: [],
  workModes: ['remote', 'onsite'],
  remoteWorldwide: true,
  internshipTypes: ['internship'],
  experienceLevels: ['internship', 'entry'],
  datePostedWithinDays: 30,
});

describe('source adapters (mocked responses)', () => {
  it('Remotive maps fields and drops irrelevant roles', async () => {
    const jobs = await remotive.search!(q, { http: fakeHttp({ 'remotive.com/api/remote-jobs': fx.remotiveFixture }) });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      title: 'Full Stack Developer Intern',
      company: 'Acme Remote',
      workMode: 'remote',
      remoteScope: 'worldwide',
      isInternship: true,
      applyUrl: 'https://remotive.com/remote-jobs/software-dev/full-stack-developer-intern-101',
    });
    expect(jobs[0].stipend).toMatchObject({ min: 1000, max: 1500, currency: 'USD', period: 'month' });
    expect(jobs[0].description).not.toMatch(/<p>/);
  });

  it('Remote OK skips the legal notice and maps salary', async () => {
    const jobs = await remoteok.search!(q, { http: fakeHttp({ 'remoteok.com/api': fx.remoteokFixture }) });
    expect(jobs.map((j) => j.title)).toEqual(['Junior React Developer']);
    expect(jobs[0].stipend).toMatchObject({ min: 30000, max: 40000, currency: 'USD', period: 'year' });
    expect(jobs[0].remoteRegions).toContain('Europe');
    expect(jobs[0].applyUrl).toMatch(/^https:\/\/remoteok\.com\//);
  });

  it('Himalayas maps location restrictions and internships', async () => {
    const jobs = await himalayas.search!(q, { http: fakeHttp({ 'himalayas.app/jobs/api/search': fx.himalayasFixture }) });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ isInternship: true, remoteScope: 'restricted', countries: expect.arrayContaining(['India', 'Singapore']) });
    expect(jobs[0].deadline).toBeInstanceOf(Date);
  });

  it('We Work Remotely parses RSS "Company: Title"', async () => {
    const jobs = await weworkremotely.search!(q, { http: fakeHttp({ 'weworkremotely.com': fx.wwrFixture }) });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ company: 'Initech', title: 'Backend Developer (Node.js)', remoteScope: 'worldwide' });
  });

  it('Simplify keeps only active listings with employer links', async () => {
    const jobs = await simplify.search!(q, { http: fakeHttp({ 'raw.githubusercontent.com': fx.simplifyFixture }) });
    expect(jobs.every((j) => j.applyUrl === 'https://stripe.com/jobs/listing/software-engineer-intern/123')).toBe(true);
    expect(jobs[0]).toMatchObject({ company: 'Stripe', workMode: 'remote', countries: ['United States'] });
  });

  it('Company boards read Greenhouse, Lever and Ashby and keep only internships and new-grad roles', async () => {
    const { companyboards, parseBoards } = await import('../src/integrations/sources/companyboards.js');
    const before = env.COMPANY_BOARDS;
    env.COMPANY_BOARDS = 'greenhouse:acme, lever:beta, ashby:gamma, bogus:entry, greenhouse:acme';
    try {
      expect(parseBoards(env.COMPANY_BOARDS)).toEqual([
        { ats: 'greenhouse', token: 'acme' },
        { ats: 'lever', token: 'beta' },
        { ats: 'ashby', token: 'gamma' },
      ]);
      const recent = new Date(Date.now() - 2 * 86400e3).toISOString();
      const http = fakeHttp({
        // More specific routes first: fakeHttp matches the first key contained in the URL.
        'greenhouse.io/v1/boards/acme/jobs/101': { id: 101, content: '&lt;p&gt;Build React and Node.js features.&lt;/p&gt;' },
        'greenhouse.io/v1/boards/acme/jobs': {
          jobs: [
            { id: 101, title: 'Software Engineering Intern, Summer 2027', absolute_url: 'https://acme.com/careers?gh_jid=101', location: { name: 'Bengaluru, India' }, first_published: recent, company_name: 'Acme', departments: [{ name: 'Engineering' }] },
            { id: 102, title: 'Senior Backend Engineer', absolute_url: 'https://acme.com/careers?gh_jid=102', location: { name: 'Remote' }, first_published: recent },
            { id: 103, title: 'Internationalisation Program Manager', absolute_url: 'https://acme.com/careers?gh_jid=103', location: { name: 'Berlin' }, first_published: recent },
          ],
        },
        'api.lever.co/v0/postings/beta': [
          { id: 'l1', text: 'Data Analyst Intern', hostedUrl: 'https://jobs.lever.co/beta/l1', applyUrl: 'https://jobs.lever.co/beta/l1/apply', createdAt: Date.now() - 86400e3, categories: { location: 'Remote - Europe', commitment: 'Internship', team: 'Data' }, workplaceType: 'remote', descriptionPlain: 'SQL and Python.', salaryRange: { min: 2000, max: 2500, currency: 'EUR', interval: 'per-month-salary' } },
          { id: 'l2', text: 'Account Executive', hostedUrl: 'https://jobs.lever.co/beta/l2', createdAt: Date.now(), categories: { commitment: 'Full-time' } },
        ],
        'api.ashbyhq.com/posting-api/job-board/gamma': {
          jobs: [
            { id: 'a1', title: 'New Grad Software Engineer', location: 'New York, NY', workplaceType: 'OnSite', employmentType: 'FullTime', descriptionPlain: 'TypeScript, React.', publishedAt: recent, jobUrl: 'https://jobs.ashbyhq.com/gamma/a1', applyUrl: 'https://jobs.ashbyhq.com/gamma/a1/application' },
            { id: 'a2', title: 'Staff Engineer', location: 'Remote', isRemote: true, publishedAt: recent, jobUrl: 'https://jobs.ashbyhq.com/gamma/a2' },
          ],
        },
      });
      const jobs = await companyboards.search!(q, { http });
      expect(jobs.map((j) => j.title).sort()).toEqual(['Data Analyst Intern', 'New Grad Software Engineer', 'Software Engineering Intern, Summer 2027']);
      const gh = jobs.find((j) => j.externalId === 'greenhouse:acme:101')!;
      expect(gh).toMatchObject({ company: 'Acme', isInternship: true, countries: ['India'], applyUrl: 'https://acme.com/careers?gh_jid=101' });
      expect(gh.description).toBe('Build React and Node.js features.');
      const lv = jobs.find((j) => j.externalId === 'lever:beta:l1')!;
      expect(lv).toMatchObject({ workMode: 'remote', applyUrl: 'https://jobs.lever.co/beta/l1/apply', sourceUrl: 'https://jobs.lever.co/beta/l1' });
      expect(lv.stipend).toMatchObject({ min: 2000, max: 2500, currency: 'EUR', period: 'month', disclosed: true });
      const ab = jobs.find((j) => j.externalId === 'ashby:gamma:a1')!;
      expect(ab).toMatchObject({ isInternship: false, experienceLevel: 'entry', workMode: 'onsite', applyUrl: 'https://jobs.ashbyhq.com/gamma/a1/application' });
      expect(http.calls.some((u) => u.includes('/jobs/102'))).toBe(false); // details only for kept roles
    } finally {
      env.COMPANY_BOARDS = before;
    }
  });

  it('Company boards survive one broken board but fail clearly when all do', async () => {
    const { companyboards } = await import('../src/integrations/sources/companyboards.js');
    const before = env.COMPANY_BOARDS;
    try {
      env.COMPANY_BOARDS = 'lever:ok,lever:gone';
      const partial = await companyboards.search!(q, {
        http: fakeHttp({
          'postings/gone': new Error('HTTP 404 from api.lever.co'),
          'postings/ok': [{ id: 'x', text: 'Software Engineer Intern', hostedUrl: 'https://jobs.lever.co/ok/x', createdAt: Date.now(), categories: { location: 'Remote' } }],
        }),
      });
      expect(partial).toHaveLength(1);
      env.COMPANY_BOARDS = 'lever:gone';
      await expect(companyboards.search!(q, { http: fakeHttp({ 'postings/gone': new Error('HTTP 404') }) })).rejects.toThrow(/All 1 company boards failed/);
    } finally {
      env.COMPANY_BOARDS = before;
    }
  });

  describe('aggregators (API key needed)', () => {
    const saved = { ...env };
    beforeAll(() => Object.assign(env, { SERPAPI_API_KEY: 'k', ADZUNA_APP_ID: 'i', ADZUNA_APP_KEY: 'k', JOOBLE_API_KEY: 'k' }));
    afterAll(() => Object.assign(env, saved));

    it('Google Jobs (SerpAPI) prefers the employer apply link and records the platform as "via"', async () => {
      const http = fakeHttp({ 'serpapi.com/search.json': fx.serpFixture });
      const jobs = await googlejobs.search!(q, { http });
      expect(jobs[0]).toMatchObject({ applyUrl: 'https://brightlabs.example/careers/mern-intern', via: 'LinkedIn', isInternship: true, countries: ['India'] });
      expect(jobs[0].stipend).toMatchObject({ currency: 'INR', min: 15000, period: 'month' });
      // "via Indeed" is normalised, and a listing with only a board link keeps that original link.
      expect(jobs[1]).toMatchObject({ via: 'Indeed', applyUrl: 'https://in.indeed.com/viewjob?jk=abc', workMode: 'remote' });
      expect(http.calls[0]).toContain('engine=google_jobs');
    });
    it('Google Jobs never prefers an unrelated re-posting site over the original listing', async () => {
      const { bestApplyLink } = await import('../src/integrations/sources/googlejobs.js');
      const opts = [
        { title: 'Some Blog', link: 'https://applynow.example-free-host.me/blogs/web-intern' },
        { title: 'Internshala', link: 'https://internshala.com/internship/detail/web-intern-123' },
      ];
      expect(bestApplyLink(opts, 'Digital Ipsum', 'Internshala')).toBe('https://internshala.com/internship/detail/web-intern-123');
      expect(bestApplyLink([...opts, { title: 'Digital Ipsum', link: 'https://digitalipsum.example/careers/1' }], 'Digital Ipsum', 'Internshala')).toBe('https://digitalipsum.example/careers/1');
      expect(bestApplyLink(opts, 'Digital Ipsum', undefined)).toBe(opts[0].link); // nothing better known: Google's first option
    });
    it('Adzuna uses advertised salaries only', async () => {
      const jobs = await adzuna.search!({ ...q, countries: ['United Kingdom'] }, { http: fakeHttp({ 'api.adzuna.com': fx.adzunaFixture }) });
      expect(jobs[0]).toMatchObject({ company: 'Tyrell', countries: ['United Kingdom'] });
      expect(jobs[0].stipend).toMatchObject({ currency: 'GBP', period: 'year', min: 28000 });
    });
    it('Jooble maps results and names the original site', async () => {
      const jobs = await jooble.search!(q, { http: fakeHttp({ 'jooble.org/api': fx.joobleFixture }) });
      expect(jobs[0]).toMatchObject({ company: 'Wayne Tech', isInternship: true, via: 'Naukri' });
    });
  });

  it('aggregators are registered and skipped until their key is set', async () => {
    const { activeSourceKeys, sourceName } = await import('../src/integrations/sources/index.js');
    const { sourceStatus } = await import('../src/services/sourceHealth.js');
    const keys = ADAPTERS.map((x) => x.key);
    for (const k of ['googlejobs', 'adzuna', 'jooble']) expect(keys).toContain(k);
    expect(googlejobs.isConfigured()).toBe(false);
    expect(adzuna.requiresCredentials).toEqual(['ADZUNA_APP_ID', 'ADZUNA_APP_KEY']);
    expect(sourceStatus(jooble)).toMatchObject({ status: 'needs_key', note: expect.stringContaining('JOOBLE_API_KEY') });
    // Sources removed for good are still dropped, and keep a readable name.
    expect(activeSourceKeys(['arbeitnow', 'jobicy', 'googlejobs', 'internshala'])).toEqual(['googlejobs', 'internshala']);
    expect(sourceName('jobicy')).toBe('Jobicy');
  });

  it('Internshala, LinkedIn, Indeed and Glassdoor follow the status of the aggregator that covers them', async () => {
    const { sourceStatus, coverageMissingCredentials } = await import('../src/services/sourceHealth.js');
    const { selectAdapters } = await import('../src/services/searchService.js');
    const linkedin = externalSources.find((s) => s.key === 'linkedin')!;
    for (const k of ['internshala', 'linkedin', 'indeed', 'glassdoor']) expect(externalSources.find((s) => s.key === k)!.coveredBy).toEqual(['googlejobs']);
    // No key: "needs API key", and the links stay as a fallback.
    expect(sourceStatus(linkedin)).toMatchObject({ status: 'needs_key', note: expect.stringContaining('SERPAPI_API_KEY') });
    expect(coverageMissingCredentials(linkedin)).toEqual(['SERPAPI_API_KEY']);
    expect(linkedin.externalLinks!(q).length).toBeGreaterThan(0);
    // Platforms no aggregator covers stay link-only.
    // Platforms no aggregator covers stay link-only; these two need a login.
    expect(sourceStatus(externalSources.find((s) => s.key === 'handshake')!).status).toBe('login_required');
    expect(sourceStatus(externalSources.find((s) => s.key === 'aicte')!).status).toBe('login_required');
    // Choosing LinkedIn also runs Google Jobs.
    expect(selectAdapters(['linkedin']).map((a) => a.key)).toEqual(['googlejobs', 'linkedin']);

    const saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'k';
    try {
      expect(coverageMissingCredentials(linkedin)).toEqual([]);
      expect(sourceStatus(linkedin, null, () => null).status).toBe('not_tested');
      const verified = { lastRunAt: new Date(), lastStatus: 'ok', lastResultsAt: new Date(), lastCount: 12 };
      expect(sourceStatus(linkedin, null, (k) => (k === 'googlejobs' ? verified : null))).toMatchObject({ status: 'searchable', note: expect.stringContaining('via LinkedIn') });
    } finally {
      env.SERPAPI_API_KEY = saved;
    }
  });

  describe('startup boards through SerpApi (mocked)', () => {
    const board = (key: string) => boardSources.find((b) => b.key === key)!;
    const saved = env.SERPAPI_API_KEY;
    beforeAll(() => { env.SERPAPI_API_KEY = 'k'; });
    afterAll(() => { env.SERPAPI_API_KEY = saved; });
    // SerpApi answers are cached in memory per instance; each test starts from an empty cache.
    beforeEach(() => clearSerpMemory());
    const routes = () => ({
      'engine=google_jobs': fx.boardJobsFixture,
      'site%3Awellfound.com': fx.wellfoundOrganicFixture,
      'site%3Aworkatastartup.com': fx.waasOrganicFixture,
      'site%3Awelcometothejungle.com': fx.wttjOrganicFixture,
      'site%3Astartup.jobs': fx.startupJobsOrganicFixture,
      'engine=google&': { organic_results: [] },
    });

    it('covers exactly the five named boards, which run as live sources with search links as fallback', () => {
      expect(boardSources.map((b) => b.key)).toEqual(['hiringcafe', 'welcometothejungle', 'wellfound', 'ycombinator', 'startupjobs']);
      for (const b of boardSources) {
        expect(b.mode).toBe('api');
        expect(b.requiresCredentials).toEqual(['SERPAPI_API_KEY']);
        expect(b.externalLinks!(q).length).toBeGreaterThan(0);
      }
    });

    it('Wellfound merges Google Jobs and site search, keeps only internship postings on wellfound.com, and dedupes', async () => {
      const http = fakeHttp(routes());
      const jobs = await board('wellfound').search!(q, { http });
      expect(jobs.map((j) => [j.title, j.company])).toEqual([
        ['Software Engineer Intern', 'Corvee'],
        ['Software Engineer Internship', 'PhrasIQ'],
        ['Software Engineer Intern – AI & Full Stack', 'Exaful'],
      ]);
      expect(jobs[0]).toMatchObject({ applyUrl: 'https://wellfound.com/jobs/4289978-software-engineering-intern', isInternship: true, countries: ['United States'] });
      expect(jobs[1]).toMatchObject({ location: 'San Francisco', applyUrl: 'https://wellfound.com/jobs/4329761-software-engineer-internship', description: expect.stringContaining('React') });
      expect(jobs[1].postedAt).toBeInstanceOf(Date);
      expect(jobs[2].workMode).toBe('remote');
      // Both roles plus 3 CV-skill phrases (MERN, React, Node.js) on Google Jobs, and one site search per role:
      // 5 + 2 calls, all "intern" queries.
      expect(http.calls).toHaveLength(7);
      expect(new Set(http.calls).size).toBe(7);
      const text = http.calls.map((u) => decodeURIComponent(u.replace(/\+/g, ' ')));
      for (const p of ['MERN Stack Developer', 'React Developer', 'Node.js Developer']) expect(text.some((u) => u.includes('engine=google_jobs') && u.includes(p))).toBe(true);
      // Site searches (budget 2) go to the roles first.
      expect(text.filter((u) => u.includes('engine=google&')).every((u) => /Full Stack Developer|Software Engineer/.test(u))).toBe(true);
      expect(http.calls.every((u) => /intern/i.test(decodeURIComponent(u)))).toBe(true);
      expect(http.calls.some((u) => decodeURIComponent(u.replace(/\+/g, ' ')).includes('Full Stack Developer'))).toBe(true);
      expect(http.calls.some((u) => decodeURIComponent(u.replace(/\+/g, ' ')).includes('Software Engineer'))).toBe(true);
    });

    it('Y Combinator reads Work at a Startup postings and skips listing pages, cut-off names and past seasons', async () => {
      const http = fakeHttp(routes());
      const jobs = await board('ycombinator').search!(q, { http });
      expect(jobs.map((j) => [j.title, j.company])).toEqual([
        ['Software Engineering Intern', 'Lance'],
        ['Full Stack Software Engineering Intern', 'RetailReady'],
      ]);
      expect(jobs[1].workMode).toBe('onsite');
      // workatastartup.com only, once per role (2 roles)
      expect(http.calls.filter((u) => u.includes('engine=google&'))).toHaveLength(2);
      expect(http.calls.filter((u) => u.includes('engine=google&')).every((u) => u.includes('site%3Aworkatastartup.com'))).toBe(true);
    });

    it('HiringCafe takes its listing from Google Jobs and drops tracking parameters', async () => {
      const jobs = await board('hiringcafe').search!(q, { http: fakeHttp(routes()) });
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ company: 'Lowes', applyUrl: 'https://hiringcafe.com/job/software-engineering-intern-abc' });
    });

    it('Welcome to the Jungle takes the company from the posting URL, not from the title', async () => {
      const jobs = await board('welcometothejungle').search!(q, { http: fakeHttp(routes()) });
      expect(jobs.map((j) => [j.title, j.company])).toEqual([['Full Stack Engineer Intern (Growth)', 'Runna']]);
    });

    it('Startup.jobs never takes "Class of 2026" (or any text inside an open bracket) as the company', async () => {
      const jobs = await board('startupjobs').search!(q, { http: fakeHttp(routes()) });
      // The first result has no reliable company, so it is left out rather than shown with a wrong one.
      expect(jobs.map((j) => [j.title, j.company])).toEqual([['Full Stack Developer Intern', 'Walrus']]);
    });

    it('a board Google has not indexed returns nothing instead of other sites\' listings', async () => {
      const http = fakeHttp({ 'engine=google_jobs': fx.boardJobsFixture, 'engine=google&': fx.wellfoundOrganicFixture });
      expect(await board('startupjobs').search!(q, { http })).toEqual([]);
    });

    it('every board sends the same Google Jobs request, so one SerpApi call serves all five', async () => {
      const http = fakeHttp(routes());
      // Run all five at once, as a search does: the identical request is shared, not repeated.
      await Promise.all(boardSources.map((b) => b.search!(q, { http })));
      // One call per phrase x country (2 roles + 3 CV-skill phrases, 1 country), not one per board.
      const jobsCalls = http.calls.filter((u) => u.includes('engine=google_jobs'));
      expect(jobsCalls).toHaveLength(5);
      expect(new Set(jobsCalls).size).toBe(5);
    });

    it('reports a used-up quota as a rate limit', async () => {
      const http = fakeHttp({ 'serpapi.com': { error: 'Your account has run out of searches.' } });
      await expect(board('wellfound').search!(q, { http })).rejects.toMatchObject({ kind: 'rate_limit' });
    });
  });

  it('parses Google result titles from the boards', () => {
    const wf = ['wellfound.com'];
    expect(parseResultTitle('Software Engineer Internship at PhrasIQ • San Francisco', 'Wellfound', wf)).toEqual({ title: 'Software Engineer Internship', company: 'PhrasIQ', location: 'San Francisco' });
    expect(parseResultTitle('Frontend Intern - Acme - Wellfound', 'Wellfound', wf)).toMatchObject({ title: 'Frontend Intern', company: 'Acme' });
    expect(parseResultTitle('Acme hiring Data Intern in Paris', 'Welcome to the Jungle', ['welcometothejungle.com'])).toEqual({ company: 'Acme', title: 'Data Intern', location: 'Paris' });
    expect(parseResultTitle('Backend Intern at ...', 'Wellfound', wf).company).toBeUndefined();
    expect(parseResultTitle('Full Stack Developer Intern (AI Focus @ Class of 2026', 'Startup.jobs', ['startup.jobs'])).toEqual({ title: 'Full Stack Developer Intern (AI Focus @ Class of 2026' });
    expect(parseResultTitle('Data Intern (Paris) at Acme', 'Startup.jobs', ['startup.jobs'])).toMatchObject({ title: 'Data Intern (Paris)', company: 'Acme' });
    expect(parseResultTitle('Frontend Intern - Internship in London - Welcome to the Jungle', 'Welcome to the Jungle', ['welcometothejungle.com']).company).toBeUndefined();
  });

  it('recognises postings for a season that is already over', () => {
    const nov2026 = new Date('2026-11-29T00:00:00Z');
    expect(namesPastSeason('Software Engineering Intern (Summer 2026)', nov2026)).toBe(true);
    expect(namesPastSeason('Intern 2025', nov2026)).toBe(true);
    expect(namesPastSeason('Software Engineer Intern (Summer 2027)', nov2026)).toBe(false);
    expect(namesPastSeason('Software Engineer Intern (Winter 2027)', nov2026)).toBe(false);
    expect(namesPastSeason('Software Engineer Intern', nov2026)).toBe(false);
  });

  it('external-only platforms build real search links', () => {
    const keys = externalSources.map((s) => s.key);
    expect(keys).toEqual(expect.arrayContaining(['internshala', 'linkedin', 'indeed', 'glassdoor', 'handshake', 'aicte']));
    for (const s of externalSources) {
      const links = s.externalLinks!(q);
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(l.url).toMatch(/^https:\/\//);
    }
    const internshala = externalSources.find((s) => s.key === 'internshala')!.externalLinks!(q);
    expect(internshala[0].url).toBe('https://internshala.com/internships/keywords-full-stack/');
  });

  it('every adapter has a unique key and declares its access mode', () => {
    const keys = ADAPTERS.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of ADAPTERS) expect(['api', 'feed', 'external']).toContain(a.mode);
  });
});
