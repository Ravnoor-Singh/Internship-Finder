import type { ExternalLink, SearchQuery, SourceAdapter } from './types.js';

/**
 * Platforms that do not offer a public API or feed and whose terms do not
 * allow automated collection. For these we only build search links that open
 * the platform itself, so the user searches there directly (and can import a
 * listing they like with "Manual import"). Where an aggregator API indexes a
 * platform (`coveredBy`), its listings also arrive through that aggregator.
 */

const enc = encodeURIComponent;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const google = (site: string, q: string) => `https://www.google.com/search?q=${enc(`site:${site} ${q}`)}`;

function topQueries(q: SearchQuery, n = 2): string[] {
  return q.queries.slice(0, n);
}

function make(
  def: Omit<SourceAdapter, 'mode' | 'isConfigured' | 'externalLinks'> & { links: (q: SearchQuery) => ExternalLink[] },
): SourceAdapter {
  const { links, ...rest } = def;
  return { ...rest, mode: 'external', isConfigured: () => true, externalLinks: links };
}

const NO_API = 'No public API or feed. Automated collection is not permitted, so we build search links that open the site directly.';

export const externalSources: SourceAdapter[] = [
  make({
    key: 'internshala',
    name: 'Internshala',
    homepage: 'https://internshala.com/',
    description: "India's largest internship platform. Listings come in through Google Jobs (SerpAPI) when its key is set.",
    accessNotes: `${NO_API} Google Jobs indexes many Internshala listings, so they appear in your results marked "via Internshala" once SERPAPI_API_KEY is set. Found something else? Paste its link into Manual Import.`,
    regions: ['India', 'Remote'],
    coveredBy: ['googlejobs'],
    internshipFocused: true,
    links: (q) => {
      const first = q.skillTerms[0] ?? q.queries[0] ?? 'software';
      const kw = topQueries(q, 2).map((t) => ({
        label: `Internshala: "${t}"`,
        url: `https://internshala.com/internships/keywords-${slug(t.replace(/\b(intern|internship)\b/gi, '').trim() || t)}/`,
      }));
      return [
        ...kw,
        { label: 'Internshala: work-from-home web development', url: 'https://internshala.com/internships/work-from-home-web-development-internships/' },
        { label: `Internshala: "${first}" internships`, url: `https://internshala.com/internships/keywords-${slug(first)}/` },
      ];
    },
  }),
  make({
    key: 'hiringcafe',
    name: 'HiringCafe',
    homepage: 'https://hiringcafe.com/',
    description: 'Job search engine that indexes company career pages.',
    accessNotes: NO_API,
    regions: ['Worldwide'],
    links: (q) =>
      topQueries(q).map((t) => ({
        label: `HiringCafe: "${t}"`,
        url: `https://hiringcafe.com/?searchState=${enc(JSON.stringify({ searchQuery: t }))}`,
      })),
  }),
  make({
    key: 'welcometothejungle',
    name: 'Welcome to the Jungle',
    homepage: 'https://www.welcometothejungle.com/',
    description: 'Startup and tech jobs, strong in France and Europe.',
    accessNotes: NO_API,
    regions: ['Europe', 'France', 'United States'],
    links: (q) =>
      topQueries(q).map((t) => ({
        label: `Welcome to the Jungle: "${t}" (internships)`,
        url: `https://www.welcometothejungle.com/en/jobs?query=${enc(t)}&refinementList%5Bcontract_type%5D%5B%5D=internship`,
      })),
  }),
  make({
    key: 'wellfound',
    name: 'Wellfound',
    homepage: 'https://wellfound.com/',
    description: 'Startup jobs (formerly AngelList Talent).',
    accessNotes: `${NO_API} Search requires a Wellfound login.`,
    regions: ['Worldwide'],
    links: (q) => [
      { label: 'Wellfound: software engineer roles', url: 'https://wellfound.com/role/r/software-engineer' },
      ...topQueries(q).map((t) => ({ label: `Wellfound via Google: "${t}"`, url: google('wellfound.com/jobs', t) })),
    ],
  }),
  make({
    key: 'ycombinator',
    name: 'Y Combinator – Work at a Startup',
    homepage: 'https://www.workatastartup.com/',
    description: 'Jobs and internships at YC-funded startups.',
    accessNotes: `${NO_API} Work at a Startup requires a login; YC's public job board is linked as well.`,
    regions: ['United States', 'Remote', 'Worldwide'],
    links: (q) => [
      { label: 'Work at a Startup: internships', url: 'https://www.workatastartup.com/jobs?jobType=internship' },
      { label: 'YC jobs: software engineer', url: 'https://www.ycombinator.com/jobs/role/software-engineer' },
      ...topQueries(q, 1).map((t) => ({ label: `YC jobs via Google: "${t}"`, url: google('ycombinator.com/companies', `${t} jobs`) })),
    ],
  }),
  make({
    key: 'linkedin',
    name: 'LinkedIn Jobs',
    homepage: 'https://www.linkedin.com/jobs/',
    description: 'Largest professional network. Listings come in through Google Jobs (SerpAPI) when its key is set.',
    accessNotes: `${NO_API} Search requires a LinkedIn login for full results. Google Jobs indexes LinkedIn listings, so they appear in your results marked "via LinkedIn" once SERPAPI_API_KEY is set.`,
    regions: ['Worldwide'],
    coveredBy: ['googlejobs'],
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
    description: 'Global job board. Listings come in through Google Jobs (SerpAPI) when its key is set.',
    accessNotes: `${NO_API} The Indeed Publisher API is closed to new developers. Google Jobs indexes Indeed listings, so they appear in your results marked "via Indeed" once SERPAPI_API_KEY is set.`,
    regions: ['Worldwide'],
    coveredBy: ['googlejobs'],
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
    description: 'Jobs with company reviews. Listings come in through Google Jobs (SerpAPI) when its key is set.',
    accessNotes: `${NO_API} Google Jobs indexes Glassdoor listings, so they appear in your results marked "via Glassdoor" once SERPAPI_API_KEY is set.`,
    regions: ['Worldwide'],
    coveredBy: ['googlejobs'],
    links: (q) => topQueries(q, 1).map((t) => ({ label: `Glassdoor: "${t}"`, url: `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${enc(t)}` })),
  }),
  make({
    key: 'startupjobs',
    name: 'Startup.jobs',
    homepage: 'https://startup.jobs/',
    description: 'Startup job board.',
    accessNotes: NO_API,
    regions: ['Worldwide'],
    links: (q) => topQueries(q, 1).map((t) => ({ label: `Startup.jobs: "${t}"`, url: `https://startup.jobs/?q=${enc(t)}` })),
  }),
  make({
    key: 'handshake',
    name: 'Handshake',
    homepage: 'https://joinhandshake.com/',
    description: 'University career network (needs a student login).',
    accessNotes: `${NO_API} Requires a university account.`,
    regions: ['United States', 'United Kingdom'],
    internshipFocused: true,
    links: (q) => topQueries(q, 1).map((t) => ({ label: `Handshake: "${t}"`, url: `https://app.joinhandshake.com/stu/postings?query=${enc(t)}` })),
  }),
  make({
    key: 'aicte',
    name: 'AICTE Internship Portal',
    homepage: 'https://internship.aicte-india.org/',
    description: "Government of India's internship portal for students of AICTE-approved institutions.",
    accessNotes: `${NO_API} Requires a student login.`,
    regions: ['India'],
    internshipFocused: true,
    links: () => [{ label: 'AICTE Internship Portal', url: 'https://internship.aicte-india.org/' }],
  }),
];
