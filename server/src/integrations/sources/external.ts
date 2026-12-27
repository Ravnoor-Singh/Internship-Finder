import { coreOfRole } from '../../services/queryBuilder.js';
import { rolePhrases } from './searchPlan.js';
import type { AccessPolicy, ExternalLink, SearchQuery, SourceAdapter } from './types.js';

/**
 * Platforms that do not offer a public API or feed and do not permit automated
 * collection (or where permission could not be confirmed). The app never requests
 * them: not in a search, an import or a link check (NO_AUTOMATION in utils/http.ts). For these we only build search links that open
 * the platform itself, so the user searches there directly (and can import a
 * listing they like with "Manual import"). The evidence for each
 * decision, with its date, is in docs/source-compliance-matrix.md.
 */

/** The day all policies below were last read. */
const CHECKED_ON = '2026-12-28';

const enc = encodeURIComponent;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function topQueries(q: SearchQuery, n = 2): string[] {
  return q.queries.slice(0, n);
}

function make(
  def: Omit<SourceAdapter, 'mode' | 'isConfigured' | 'externalLinks' | 'policy'> & { policy: Omit<AccessPolicy, 'checkedOn'>; links: (q: SearchQuery) => ExternalLink[] },
): SourceAdapter {
  const { links, policy, ...rest } = def;
  return { ...rest, policy: { ...policy, checkedOn: CHECKED_ON }, mode: 'external', isConfigured: () => true, externalLinks: links };
}

const google = (site: string, q: string) => `https://www.google.com/search?q=${enc(`site:${site} ${q}`)}`;
/** The user's first roles as search phrases (links are kept to a useful few). */
const linkRoles = (q: SearchQuery, n = 2) => rolePhrases(q).slice(0, n);
/** " Germany" for a Google search when the user picked countries (the first one), else nothing. */
const where = (q: SearchQuery) => (q.countries[0] ? ` ${q.countries[0]}` : '');
const isSoftware = (p: string) => /software (engineer|developer|development)/i.test(p);

export const externalSources: SourceAdapter[] = [
  make({
    key: 'internshala',
    name: 'Internshala',
    homepage: 'https://internshala.com/',
    description: "India's largest internship platform.",
    accessNotes: 'Its terms forbid bots, scripts and data scraping without written consent, and robots.txt blocks its search and detail pages.',
    policy: { decision: 'terms_restricted', url: 'https://internshala.com/terms' },
    regions: ['India', 'Remote'],
    internshipFocused: true,
    links: (q) => {
      const first = q.skillTerms[0] ?? q.queries[0] ?? 'software';
      const kw = topQueries(q, 2).map((t) => ({
        label: `Internshala: "${t}"`,
        // Internshala's keyword pages use short category words ("keywords-full-stack").
        url: `https://internshala.com/internships/keywords-${slug(coreOfRole(t) || t)}/`,
      }));
      return [
        ...kw,
        { label: 'Internshala: work-from-home web development', url: 'https://internshala.com/internships/work-from-home-web-development-internships/' },
        { label: `Internshala: "${first}" internships`, url: `https://internshala.com/internships/keywords-${slug(first)}/` },
      ];
    },
  }),
  make({
    key: 'linkedin',
    name: 'LinkedIn Jobs',
    homepage: 'https://www.linkedin.com/jobs/',
    description: 'Largest professional network.',
    accessNotes: 'Its User Agreement forbids scripts and crawlers that copy its content, and robots.txt blocks general crawlers.',
    policy: { decision: 'terms_restricted', url: 'https://www.linkedin.com/legal/user-agreement' },
    regions: ['Worldwide'],
    links: (q) =>
      topQueries(q).flatMap((t) =>
        (q.countries.length ? q.countries.slice(0, 2) : ['Worldwide']).map((c) => ({
          label: `LinkedIn: "${t}" in ${c}`,
          url: `https://www.linkedin.com/jobs/search/?keywords=${enc(t)}&location=${enc(c)}${q.internshipFocus ? '&f_E=1' : ''}${q.remote ? '' : ''}`,
        })),
      ),
  }),
  make({
    key: 'indeed',
    name: 'Indeed',
    homepage: 'https://www.indeed.com/',
    description: 'Global job board.',
    accessNotes: 'Its terms forbid bots and scraping without express written permission. The Indeed Publisher API is closed to new developers.',
    policy: { decision: 'terms_restricted', url: 'https://www.indeed.com/legal' },
    regions: ['Worldwide'],
    links: (q) => {
      const domains: Record<string, string> = { India: 'in.indeed.com', 'United Kingdom': 'uk.indeed.com', Germany: 'de.indeed.com', Canada: 'ca.indeed.com', Singapore: 'sg.indeed.com', Netherlands: 'nl.indeed.com', France: 'fr.indeed.com', Switzerland: 'ch.indeed.com' };
      const countries = q.countries.length ? q.countries.slice(0, 2) : ['United States'];
      return topQueries(q, 1).flatMap((t) =>
        countries.map((c) => ({ label: `Indeed ${c}: "${t}"`, url: `https://${domains[c] ?? 'www.indeed.com'}/jobs?q=${enc(t)}` })),
      );
    },
  }),
  make({
    key: 'glassdoor',
    name: 'Glassdoor',
    homepage: 'https://www.glassdoor.com/',
    description: 'Jobs with company reviews.',
    accessNotes: 'Its terms forbid automated agents and scraping without express written permission.',
    policy: { decision: 'terms_restricted', url: 'https://www.glassdoor.com/about/terms' },
    regions: ['Worldwide'],
    links: (q) => topQueries(q, 1).map((t) => ({ label: `Glassdoor: "${t}"`, url: `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${enc(t)}` })),
  }),
  make({
    key: 'handshake',
    name: 'Handshake',
    homepage: 'https://joinhandshake.com/',
    description: 'University career network (needs a student login).',
    accessNotes: 'Needs a university account, and its terms forbid collecting job descriptions in bulk.',
    policy: { decision: 'login_required', url: 'https://joinhandshake.com/legal/tos/' },
    regions: ['United States', 'United Kingdom'],
    internshipFocused: true,
    links: (q) => topQueries(q, 1).map((t) => ({ label: `Handshake: "${t}"`, url: `https://app.joinhandshake.com/stu/postings?query=${enc(t)}` })),
  }),
  make({
    key: 'aicte',
    name: 'AICTE Internship Portal',
    homepage: 'https://internship.aicte-india.org/',
    description: "Government of India's internship portal for students of AICTE-approved institutions.",
    accessNotes: 'Its listings load from an address that its robots.txt disallows. Applying needs a student login.',
    policy: { decision: 'robots_disallowed', url: 'https://internship.aicte-india.org/robots.txt' },
    regions: ['India'],
    internshipFocused: true,
    links: () => [{ label: 'AICTE Internship Portal', url: 'https://internship.aicte-india.org/' }],
  }),
  make({
    key: 'hiringcafe',
    name: 'HiringCafe',
    homepage: 'https://hiringcafe.com/',
    description: 'Job search engine that indexes company career pages.',
    accessNotes: 'Its terms allow personal use only and forbid copying or redistributing its material.',
    policy: { decision: 'terms_restricted', url: 'https://hiringcafe.com/terms-and-conditions' },
    regions: ['Worldwide'],
    links: (q) =>
      linkRoles(q).map((t) => ({
        label: `HiringCafe: "${t} intern"`,
        url: `https://hiringcafe.com/?searchState=${enc(JSON.stringify({ searchQuery: `${t} intern` }))}`,
      })),
  }),
  make({
    key: 'welcometothejungle',
    name: 'Welcome to the Jungle',
    homepage: 'https://www.welcometothejungle.com/',
    description: 'Startup and tech jobs, strong in France and Europe.',
    accessNotes: 'Its terms forbid software, scripts and robots that scrape or copy the site.',
    policy: { decision: 'terms_restricted', url: 'https://www.welcometothejungle.com/en/pages/terms' },
    regions: ['Europe', 'France', 'United States'],
    links: (q) =>
      linkRoles(q).map((t) => ({
        label: `Welcome to the Jungle: "${t}" (internships)`,
        url: `https://www.welcometothejungle.com/en/jobs?query=${enc(t)}&refinementList%5Bcontract_type%5D%5B%5D=internship`,
      })),
  }),
  make({
    key: 'wellfound',
    name: 'Wellfound',
    homepage: 'https://wellfound.com/',
    description: 'Startup jobs (formerly AngelList Talent).',
    accessNotes: 'Its terms forbid harvesting or scraping content, except by public search engines.',
    policy: { decision: 'terms_restricted', url: 'https://wellfound.com/terms' },
    regions: ['Worldwide'],
    // Wellfound's own search needs a login, so the link is a Google search of its public job pages.
    links: (q) => [
      ...linkRoles(q).map((t) => ({ label: `Wellfound via Google: "${t} intern"${where(q)}`, url: google('wellfound.com/jobs', `"${t} intern"${where(q)}`) })),
      ...(linkRoles(q).some(isSoftware) ? [{ label: 'Wellfound: software engineer roles', url: 'https://wellfound.com/role/r/software-engineer' }] : []),
    ],
  }),
  make({
    key: 'ycombinator',
    name: 'Y Combinator – Work at a Startup',
    homepage: 'https://www.workatastartup.com/',
    description: 'Jobs and internships at YC-funded startups.',
    accessNotes: 'Y Combinator’s terms forbid data mining, robots and scraping. Many YC startups are still read directly from their own job boards (see Company career boards).',
    policy: { decision: 'terms_restricted', url: 'https://www.ycombinator.com/legal/' },
    regions: ['United States', 'Remote', 'Worldwide'],
    links: (q) => [
      ...linkRoles(q).map((t) => ({ label: `Work at a Startup via Google: "${t} intern"`, url: google('workatastartup.com/jobs', `"${t} intern"`) })),
      { label: 'Work at a Startup: internships', url: 'https://www.workatastartup.com/jobs?jobType=internship' },
      ...(linkRoles(q).some(isSoftware) ? [{ label: 'YC jobs: software engineer', url: 'https://www.ycombinator.com/jobs/role/software-engineer' }] : []),
    ],
  }),
  make({
    key: 'startupjobs',
    name: 'Startup.jobs',
    homepage: 'https://startup.jobs/',
    description: 'Startup job board.',
    accessNotes: 'The site refused our request to read its terms, so permission could not be confirmed.',
    policy: { decision: 'needs_authorization', url: 'https://startup.jobs/terms' },
    regions: ['Worldwide'],
    links: (q) => linkRoles(q).map((t) => ({ label: `Startup.jobs: "${t} intern"`, url: `https://startup.jobs/?q=${enc(`${t} intern`)}` })),
  }),
];
