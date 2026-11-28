/**
 * Adapter tests use MOCKED provider responses (see fixtures.ts). They check
 * field mapping and filtering only – they are not real search results.
 * Live checks against the real APIs are in scripts/live-sources.ts.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { remotive } from '../src/integrations/sources/remotive.js';
import { remoteok } from '../src/integrations/sources/remoteok.js';
import { himalayas } from '../src/integrations/sources/himalayas.js';
import { weworkremotely } from '../src/integrations/sources/weworkremotely.js';
import { arbeitnow } from '../src/integrations/sources/arbeitnow.js';
import { jobicy } from '../src/integrations/sources/jobicy.js';
import { simplify } from '../src/integrations/sources/simplify.js';
import { googlejobs } from '../src/integrations/sources/googlejobs.js';
import { adzuna } from '../src/integrations/sources/adzuna.js';
import { jooble } from '../src/integrations/sources/jooble.js';
import { externalSources } from '../src/integrations/sources/external.js';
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

  it('Arbeitnow detects working-student roles in Germany', async () => {
    const jobs = await arbeitnow.search!(q, { http: fakeHttp({ 'arbeitnow.com/api/job-board-api': fx.arbeitnowFixture }) });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ isInternship: true, countries: ['Germany'], workMode: 'onsite' });
  });

  it('Jobicy maps annual salary', async () => {
    const jobs = await jobicy.search!(q, { http: fakeHttp({ 'jobicy.com/api/jobs': fx.jobicyFixture }) });
    expect(jobs[0]).toMatchObject({ title: 'Frontend Developer', experienceLevel: 'entry' });
    expect(jobs[0].stipend).toMatchObject({ currency: 'EUR', period: 'year', min: 20000 });
  });

  it('Simplify keeps only active listings with employer links', async () => {
    const jobs = await simplify.search!(q, { http: fakeHttp({ 'raw.githubusercontent.com': fx.simplifyFixture }) });
    expect(jobs.every((j) => j.applyUrl === 'https://stripe.com/jobs/listing/software-engineer-intern/123')).toBe(true);
    expect(jobs[0]).toMatchObject({ company: 'Stripe', workMode: 'remote', countries: ['United States'] });
  });

  describe('credentialed providers', () => {
    const saved = { ...env };
    beforeAll(() => Object.assign(env, { SEARCH_API_KEY: 'k', ADZUNA_APP_ID: 'i', ADZUNA_APP_KEY: 'k', JOOBLE_API_KEY: 'k' }));
    afterAll(() => Object.assign(env, saved));

    it('Google Jobs (SerpAPI) prefers the employer apply link and records "via"', async () => {
      const http = fakeHttp({ 'serpapi.com/search.json': fx.serpFixture });
      const jobs = await googlejobs.search!(q, { http });
      expect(jobs[0]).toMatchObject({ applyUrl: 'https://brightlabs.example/careers/mern-intern', via: 'LinkedIn', isInternship: true, countries: ['India'] });
      expect(jobs[0].stipend).toMatchObject({ currency: 'INR', min: 15000, period: 'month' });
      expect(http.calls[0]).toContain('engine=google_jobs');
    });
    it('Adzuna uses advertised salaries only', async () => {
      const jobs = await adzuna.search!({ ...q, countries: ['United Kingdom'] }, { http: fakeHttp({ 'api.adzuna.com': fx.adzunaFixture }) });
      expect(jobs[0]).toMatchObject({ company: 'Tyrell', countries: ['United Kingdom'] });
      expect(jobs[0].stipend).toMatchObject({ currency: 'GBP', period: 'year', min: 28000 });
    });
    it('Jooble maps results', async () => {
      const jobs = await jooble.search!(q, { http: fakeHttp({ 'jooble.org/api': fx.joobleFixture }) });
      expect(jobs[0]).toMatchObject({ company: 'Wayne Tech', isInternship: true, via: 'naukri.com' });
    });
  });

  it('credentialed adapters report missing keys', () => {
    expect(googlejobs.isConfigured()).toBe(false);
    expect(adzuna.requiresCredentials).toEqual(['ADZUNA_APP_ID', 'ADZUNA_APP_KEY']);
  });

  it('external-only platforms build real search links', () => {
    const keys = externalSources.map((s) => s.key);
    expect(keys).toEqual(expect.arrayContaining(['internshala', 'hiringcafe', 'welcometothejungle', 'wellfound', 'ycombinator', 'linkedin', 'indeed', 'glassdoor', 'startupjobs', 'handshake', 'aicte']));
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
    for (const a of ADAPTERS) expect(['api', 'feed', 'search-api', 'external']).toContain(a.mode);
  });
});
