/**
 * Search phrases (roles and CV skills),
 * listing-URL validation and the generated search links. Mocked providers only.
 */
import { describe, expect, it } from 'vitest';
import { buildSearchQuery } from '../src/services/queryBuilder.js';
import { rolePhrases } from '../src/integrations/sources/searchPlan.js';
import { externalSources } from '../src/integrations/sources/external.js';
import { isSafeSearchLink } from '../src/services/sourceHealth.js';
import { cleanListingUrl, listingUrlProblem } from '../src/utils/listingUrl.js';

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
});

describe('generated search links', () => {
  const all = externalSources;

  it('are https links on the site itself or a Google search, for every source', () => {
    for (const s of all) {
      const links = s.externalLinks!(query(['Backend Developer Intern'], ['Germany']));
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(isSafeSearchLink(l.url, s.homepage), `${s.key}: ${l.url}`).toBe(true);
    }
  });

  it('use the selected role and country, not a fixed role', () => {
    const wellfound = externalSources.find((b) => b.key === 'wellfound')!;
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
    const startup = externalSources.find((b) => b.key === 'startupjobs')!;
    expect(startup.externalLinks!(query(['AI/ML & Data Intern'], []))[0].url).toBe('https://startup.jobs/?q=AI%2FML%20%26%20Data%20intern');
    expect(decodeURIComponent(startup.externalLinks!(query([], []))[0].url)).toContain('Software Engineer intern');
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

  it('keeps at most 3 skill phrases, and never CV text or personal data', async () => {
    const { skillPhrases } = await import('../src/integrations/sources/searchPlan.js');
    expect(skillPhrases(withSkills(['X Intern'], ['React', 'Node.js', 'Python', 'Java', 'Flutter', 'AWS', 'Figma', 'SQL']))).toHaveLength(3);
    const leaky = ['React', 'riya.sharma@example.com', '+91 98765 43210', 'Riya Sharma', '221B Baker Street', 'I built a dashboard for my college'];
    expect(skillPhrases(withSkills(['X Intern'], leaky))).toEqual(['React Developer']);
  });
});
