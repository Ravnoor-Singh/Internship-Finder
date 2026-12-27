/**
 * Adapter tests use MOCKED provider responses (see fixtures.ts). They check
 * field mapping and filtering only – they are not real search results.
 * Live checks against the real APIs are in scripts/live-sources.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { remotive } from '../src/integrations/sources/remotive.js';
import { remoteok } from '../src/integrations/sources/remoteok.js';
import { himalayas } from '../src/integrations/sources/himalayas.js';
import { weworkremotely } from '../src/integrations/sources/weworkremotely.js';
import { simplify } from '../src/integrations/sources/simplify.js';
import { externalSources } from '../src/integrations/sources/external.js';
import { ADAPTERS } from '../src/integrations/sources/index.js';
import { buildSearchQuery } from '../src/services/queryBuilder.js';
import { env } from '../src/config/env.js';
import * as fx from './fixtures.js';
import { UpstreamError } from '../src/utils/http.js';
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

  it('Himalayas reads every page of its internship filter for the user\'s country', async () => {
    const intern = (i: number) => ({ title: `Software Engineer Intern ${i}`, companyName: 'Co', employmentType: 'Intern', locationRestrictions: ['India'], categories: [], applicationLink: `https://himalayas.app/j/${i}`, guid: `g${i}`, pubDate: Math.floor(Date.now() / 1000) });
    const calls: URLSearchParams[] = [];
    const http = { getJson: async (url: string) => {
      const p = new URL(url).searchParams;
      calls.push(p);
      if (!p.get('employment_type')) return { jobs: [] };
      const page = Number(p.get('page') ?? 1);
      return { totalCount: 45, jobs: Array.from({ length: page === 3 ? 5 : 20 }, (_, i) => intern((page - 1) * 20 + i)) };
    } } as never;
    const jobs = await himalayas.search!(q, { http });
    expect(jobs).toHaveLength(45);
    expect(jobs.every((j) => j.isInternship)).toBe(true);
    const filtered = calls.filter((p) => p.get('employment_type') === 'Intern');
    expect(filtered.map((p) => p.get('country'))).toEqual(['India', 'India', 'India']);
    calls.length = 0;
    await himalayas.search!({ ...q, internshipFocus: false }, { http });
    expect(calls.some((p) => p.get('employment_type'))).toBe(false);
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
            { id: 101, title: 'Software Engineering Intern, Summer 2027', absolute_url: 'https://acme.com/careers?gh_jid=101', location: { name: 'Bengaluru, India' }, first_published: recent, company_name: 'Acme Job Board ', departments: [{ name: 'Engineering' }] },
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
      expect(gh).toMatchObject({ company: 'Acme', // the board is called "Acme Job Board "
        isInternship: true, countries: ['India'], applyUrl: 'https://acme.com/careers?gh_jid=101' });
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

  it('Company boards stop asking for descriptions once Greenhouse says "too many requests", and keep the listings', async () => {
    const { companyboards } = await import('../src/integrations/sources/companyboards.js');
    const before = env.COMPANY_BOARDS;
    env.COMPANY_BOARDS = 'greenhouse:acme,greenhouse:beta';
    try {
      const jobs = Array.from({ length: 15 }, (_, i) => ({ id: i, title: 'Software Engineer Intern', absolute_url: `https://acme.com/jobs/${i}`, location: { name: 'Pune, India' } }));
      const http = fakeHttp({ '/jobs/': new UpstreamError('HTTP 429', 'rate_limit', 429), '/jobs': { jobs } });
      const found = await companyboards.search!(q, { http });
      expect(found).toHaveLength(30);
      expect(http.calls.filter((u) => u.includes('/jobs/')).length).toBeLessThanOrEqual(8); // only those already under way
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

  it('paid aggregators are gone: never selected, and old saved keys are dropped but keep a readable name', async () => {
    const { activeSourceKeys, sourceName } = await import('../src/integrations/sources/index.js');
    const { selectAdapters } = await import('../src/services/searchService.js');
    const retired = ['googlejobs', 'adzuna', 'jooble', 'arbeitnow', 'jobicy'];
    for (const k of retired) expect(ADAPTERS.map((x) => x.key)).not.toContain(k);
    expect(activeSourceKeys([...retired, 'internshala'])).toEqual(['internshala']);
    expect(selectAdapters(['googlejobs', 'linkedin']).map((a) => a.key)).toEqual(['linkedin']);
    expect(sourceName('googlejobs')).toBe('Google Jobs');
  });

  it('Himalayas and Remotive are sent fixed role and skill phrases, never raw CV text', async () => {
    const leaky = { ...q, queries: ['riya@example.com'], skillTerms: ['react', 'riya@example.com'] };
    const h = fakeHttp({ 'himalayas.app': { jobs: [] } });
    const r = fakeHttp({ 'remotive.com': { jobs: [] } });
    await himalayas.search!(leaky, { http: h });
    await remotive.search!(leaky, { http: r });
    const sent = decodeURIComponent([...h.calls, ...r.calls].join(' '));
    expect(sent).toContain('Full Stack Developer');
    expect(sent).not.toContain('riya');
  });

  it('a changed format or a total failure is an error, never an empty success', async () => {
    const ask = (s: (typeof ADAPTERS)[number], answer: unknown) => s.search!(q, { http: { getJson: async () => answer, getText: async () => String(answer) } as never });
    for (const s of [remotive, remoteok, himalayas, simplify]) await expect(ask(s, { renamed: [] }), s.key).rejects.toMatchObject({ kind: 'structure_changed' });
    await expect(ask(weworkremotely, '<html>Down for maintenance</html>')).rejects.toMatchObject({ kind: 'structure_changed' });
    expect(await ask(weworkremotely, '<rss><channel><title>Jobs</title></channel></rss>')).toEqual([]);
    const limited = new UpstreamError('HTTP 429', 'rate_limit', 429);
    await expect(simplify.search!(q, { http: { getJson: async () => { throw limited; } } as never })).rejects.toBe(limited);
  });

  it('external-only platforms build real search links', () => {
    const keys = externalSources.map((s) => s.key);
    expect(keys).toEqual(expect.arrayContaining(['internshala', 'linkedin', 'indeed', 'glassdoor', 'handshake', 'aicte', 'hiringcafe', 'welcometothejungle', 'wellfound', 'ycombinator', 'startupjobs']));
    for (const s of externalSources) {
      const links = s.externalLinks!(q);
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(l.url).toMatch(/^https:\/\//);
    }
    const internshala = externalSources.find((s) => s.key === 'internshala')!.externalLinks!(q);
    expect(internshala[0].url).toBe('https://internshala.com/internships/keywords-full-stack/');
  });

  it('restricted sites are never contacted: no search function, a policy page, and a status that says why', async () => {
    const { sourceStatus, testSource, probeQuery } = await import('../src/services/sourceHealth.js');
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));
    const http = fakeHttp({});
    try {
      const status: Record<string, string> = {};
      for (const s of externalSources) {
        expect(s.search, s.key).toBeUndefined();
        expect(s.policy?.url, s.key).toMatch(/^https:\/\//);
        s.externalLinks!(probeQuery());
        status[s.key] = sourceStatus(s, { lastStatus: 'ok', lastCount: 9, lastRunAt: new Date() }).status; // even a stale "ok" record cannot make it look searchable
        const r = await testSource(s, { http });
        expect(r, s.key).toMatchObject({ count: 0, samples: [], policyCheck: { decision: status[s.key], url: s.policy!.url, checkedOn: '2026-12-28' }, linkCheck: { invalid: [] } });
        expect(r.policyCheck!.needed.length).toBeGreaterThan(20);
        expect(r.error).toBeUndefined();
      }
      expect(status).toEqual({
        internshala: 'terms_restricted', linkedin: 'terms_restricted', indeed: 'terms_restricted', welcometothejungle: 'terms_restricted', wellfound: 'terms_restricted', ycombinator: 'terms_restricted',
        glassdoor: 'terms_restricted', hiringcafe: 'terms_restricted', startupjobs: 'needs_authorization',
        handshake: 'login_required', aicte: 'robots_disallowed',
      });
      expect(http.calls).toEqual([]);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it('importing or checking a link never opens a restricted site, not even through a redirect', async () => {
    const { extractFromUrl } = await import('../src/services/importService.js');
    const { checkUrl } = await import('../src/services/linkVerifier.js');
    const dns = await import('node:dns/promises');
    const lookup = vi.spyOn(dns.default, 'lookup').mockResolvedValue([{ address: '93.184.215.14', family: 4 }] as never);
    const opened: string[] = [];
    const web = (async (url: string) => {
      opened.push(url);
      return url.endsWith('/robots.txt') ? new Response('', { status: 404 }) : new Response('', { status: 302, headers: { location: 'https://www.linkedin.com/jobs/view/1' } });
    }) as unknown as typeof fetch;
    try {
      const homes = [...externalSources.map((s) => s.homepage), 'https://www.workatastartup.com/jobs/1', 'https://in.indeed.com/x', 'https://www.glassdoor.co.in/x', 'https://hiring.cafe/x'];
      for (const url of homes) {
        await expect(extractFromUrl(url, web), url).rejects.toThrow(/does not allow automated reading/);
        expect((await checkUrl(url, 0, web)).status, url).toBe('unverified');
      }
      expect(opened).toEqual([]);
      await expect(extractFromUrl('https://short.example/abc', web)).rejects.toThrow(/does not allow automated reading/);
      expect(opened).toEqual(['https://short.example/robots.txt', 'https://short.example/abc']);
    } finally {
      lookup.mockRestore();
    }
  });

  it('every default company board is well-formed and listed once', async () => {
    const { DEFAULT_COMPANY_BOARDS, parseBoards } = await import('../src/integrations/sources/companyboards.js');
    expect(parseBoards(DEFAULT_COMPANY_BOARDS)).toHaveLength(DEFAULT_COMPANY_BOARDS.split(',').length);
  });

  it('every adapter has a unique key and declares its access mode', () => {
    const keys = ADAPTERS.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of ADAPTERS) expect(['api', 'feed', 'scrape', 'external']).toContain(a.mode);
  });
});
