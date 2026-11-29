import { env } from '../../config/env.js';
import { parseLocation } from '../../utils/geo.js';
import {
  inferDuration,
  inferWorkMode,
  looksLikeInternship,
  parseRelativeDate,
  parseStipend,
} from '../../utils/jobParse.js';
import { canonicalizeUrl, decodeEntities, normalizeForKey } from '../../utils/text.js';
import { platformName } from './platforms.js';
import { DEFAULT_LOCATION, googleJobsParams, type GoogleJobsResponse } from './googlejobs.js';
import { allPhrases, planLocations, planSearches, reportCoverage, rolePhrases, runPlan, searchPhrases, settle } from './searchPlan.js';
import { serpSearch } from './serpapi.js';
import { withinDays, type ExternalLink, type RawJob, type SearchQuery, type SourceAdapter } from './types.js';

/**
 * Startup job boards with no public API or feed. We never fetch their pages.
 * Instead we ask SerpApi what Google has indexed from them, two ways:
 *  1. Google Jobs (engine=google_jobs): listings whose apply link is on the board.
 *  2. Google Search (engine=google, "site:board.com ... intern"): links to
 *     individual job postings on the board.
 * Each listing keeps its original URL on the board. Without SERPAPI_API_KEY, or
 * when SerpApi fails or the quota is used up, the board's search links are shown
 * instead, as before.
 */

interface BoardDef {
  key: string;
  name: string;
  homepage: string;
  description: string;
  regions: string[];
  internshipFocused?: boolean;
  domains: string[];
  /** Domains searched with "site:" (one query each). Defaults to `domains`. */
  siteDomains?: string[];
  /** Matches the path of an individual job posting (not a search or listing page). */
  posting: RegExp;
  /** Pulls a company slug out of a posting path, where the board puts one there. */
  companyFromPath?: RegExp;
  links: (q: SearchQuery) => ExternalLink[];
}

interface SerpJobsResult {
  job_id: string;
  title: string;
  company_name?: string;
  location?: string;
  via?: string;
  description?: string;
  thumbnail?: string;
  detected_extensions?: { posted_at?: string; schedule_type?: string; work_from_home?: boolean; salary?: string };
  apply_options?: { title?: string; link: string }[];
}

interface SerpOrganicResult {
  title: string;
  link: string;
  snippet?: string;
  date?: string;
}

const enc = encodeURIComponent;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

const onDomain = (url: string, domains: string[]) => {
  const h = hostOf(url);
  return Boolean(h) && domains.some((d) => h === d || h.endsWith(`.${d}`));
};

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

const titleCase = (slug: string) =>
  slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/**
 * Google keeps old postings indexed. A title naming a season that is over
 * ("Software Engineering Intern (Summer 2026)" in November 2026) is dropped.
 */
export function namesPastSeason(title: string, now = new Date()): boolean {
  const year = now.getFullYear();
  const ends: Record<string, number> = { winter: 2, spring: 5, summer: 8, fall: 11, autumn: 11 };
  for (const m of title.matchAll(/\b(?:(winter|spring|summer|fall|autumn)\s+)?(20\d{2})\b/gi)) {
    const y = Number(m[2]);
    if (y < year) return true;
    const season = m[1]?.toLowerCase();
    if (y === year && season && now.getMonth() > ends[season]) return true;
  }
  return false;
}

/** The search phrase: the user's main role, always as an internship. */
export function boardTerm(phrase: string): string {
  const role = phrase.replace(/\b(intern(ship)?s?)\b/gi, '').replace(/\s+/g, ' ').trim();
  return `${role || 'software engineer'} intern`;
}

/** True when a piece of text opens more brackets than it closes, or the other way round. */
function unbalanced(s: string): boolean {
  let depth = 0;
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (depth < 0) return true;
  }
  return depth !== 0;
}

/**
 * Google result titles look like "Software Engineer Intern at Acme | Y Combinator",
 * "Acme hiring Software Engineering Intern in Paris" or "Frontend Intern - Acme - Wellfound".
 */
export function parseResultTitle(raw: string, boardName: string, domains: string[]): { title: string; company?: string; location?: string } {
  let t = decodeEntities(raw).replace(/\s+/g, ' ').trim();
  const boardWords = [boardName, ...domains, ...domains.map((d) => d.split('.')[0])].map((w) => w.toLowerCase());
  // Drop a trailing " | Board", " - Board", " · Board" and similar.
  for (let i = 0; i < 2; i++) {
    const m = t.match(/^(.*\S)\s+[|·•–—-]\s+([^|·•–—]+)$/);
    const tail = m?.[2].toLowerCase().trim() ?? '';
    const isBoard = tail.length >= 3 && (boardWords.some((w) => tail.includes(w) || w.includes(tail)) || platformName(tail) === platformName(boardName));
    if (m && isBoard) t = m[1].trim();
  }
  const tidy = (c?: string) => {
    // "RetailReady(W24)" -> "RetailReady"; a cut-off name ("..." in Google's title) is no name at all.
    const v = c?.replace(/\s*\((?:[SWFX]\d{2}|YC [SWFX]\d{2})\)\s*$/i, '').trim();
    if (!v || /^(\.{3}|…)$/.test(v) || /(\.{3}|…)$/.test(v)) return undefined;
    // Labels that are part of the title, not a company: "Class of 2026", "Internship in London", "Summer 2027".
    if (/^(class|batch) of\b|^(intern(ship)?s?|summer|winter|spring|fall|autumn)\b|^(remote|hybrid|on-?site)$/i.test(v)) return undefined;
    // An unclosed bracket means the split happened inside the title ("Intern (AI Focus @ Class of 2026").
    return unbalanced(v) ? undefined : v;
  };
  let m = t.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+(.+))?$/i);
  if (m) return { company: tidy(m[1]), title: m[2].trim(), location: m[3]?.trim() };
  m = t.match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[•·|]\s*(.+))?$/i);
  // "at"/"@" inside an open bracket belongs to the title, so it does not split it.
  if (m && !unbalanced(m[1])) return { title: m[1].trim(), company: tidy(m[2]), location: m[3]?.trim() };
  if (m) return { title: t };
  // "Software Engineer Intern – AI & Full Stack | Exaful": the company is after the last "|".
  m = t.match(/^(.+)\s\|\s([^|]+)$/);
  if (m) return { title: m[1].trim(), company: tidy(m[2]) };
  m = t.match(/^(.+?)\s+[-–—]\s+(.+?)(?:\s+[-–—]\s+(.+))?$/);
  if (m) return { title: m[1].trim(), company: tidy(m[2]), location: m[3]?.trim() };
  return { title: t };
}

function fromGoogleJobs(def: BoardDef, j: SerpJobsResult): RawJob | null {
  const onBoard = (j.apply_options ?? []).find((o) => onDomain(o.link, def.domains));
  if (!onBoard) return null;
  const ext = j.detected_extensions ?? {};
  const description = j.description ?? '';
  if (!looksLikeInternship(j.title, ext.schedule_type)) return null;
  const geo = parseLocation(j.location);
  const mode = ext.work_from_home ? 'remote' : inferWorkMode(j.location, description.slice(0, 1500));
  return {
    externalId: `gj:${j.job_id}`,
    title: j.title,
    company: j.company_name || 'Unknown company',
    companyLogo: j.thumbnail,
    description,
    location: j.location ?? '',
    countries: geo.countries,
    workMode: mode,
    remoteScope: mode === 'remote' ? (geo.worldwide ? 'worldwide' : 'restricted') : 'unknown',
    remoteRegions: geo.regions,
    employmentType: 'internship',
    isInternship: true,
    experienceLevel: 'internship',
    duration: inferDuration(description),
    stipend: parseStipend(ext.salary),
    tags: [],
    postedAt: parseRelativeDate(ext.posted_at),
    // Google adds utm_* tracking to apply links; keep the plain posting URL.
    applyUrl: canonicalizeUrl(onBoard.link),
    sourceUrl: canonicalizeUrl(onBoard.link),
  };
}

function fromOrganic(def: BoardDef, r: SerpOrganicResult): RawJob | null {
  if (!onDomain(r.link, def.domains) || !def.posting.test(pathOf(r.link))) return null;
  const parsed = parseResultTitle(r.title, def.name, def.domains);
  const snippet = decodeEntities(r.snippet ?? '');
  // The title must say it is an internship. A snippet can mention interns on a
  // non-intern posting ("Full Stack Engineer ... mentor our interns").
  if (!looksLikeInternship(parsed.title)) return null;
  const slug = def.companyFromPath ? pathOf(r.link).match(def.companyFromPath)?.[1] : undefined;
  // Where the posting URL names the company (/companies/runna/jobs/...), that is more reliable than
  // a title split; the title's spelling is kept when both agree ("PhrasIQ" rather than "Phrasiq").
  const fromUrl = slug ? titleCase(slug) : '';
  const agrees = parsed.company && fromUrl && normalizeForKey(parsed.company).replace(/\s/g, '') === normalizeForKey(fromUrl).replace(/\s/g, '');
  const company = fromUrl ? (agrees ? parsed.company! : fromUrl) : parsed.company || '';
  // Without a company we cannot show or deduplicate the listing reliably.
  if (!company || platformName(company) === platformName(def.name)) return null;
  const location = parsed.location ?? '';
  const geo = parseLocation(`${location} ${snippet}`);
  const mode = inferWorkMode(parsed.title, location, snippet);
  return {
    externalId: `g:${canonicalizeUrl(r.link)}`,
    title: parsed.title,
    company,
    description: snippet,
    location,
    countries: geo.countries,
    workMode: mode,
    remoteScope: mode === 'remote' ? (geo.worldwide ? 'worldwide' : 'restricted') : 'unknown',
    remoteRegions: geo.regions,
    employmentType: 'internship',
    isInternship: true,
    experienceLevel: 'internship',
    duration: inferDuration(snippet),
    stipend: parseStipend(snippet),
    tags: [],
    postedAt: parseRelativeDate(r.date),
    applyUrl: r.link,
    sourceUrl: r.link,
  };
}

function makeBoard(def: BoardDef): SourceAdapter {
  return {
    key: def.key,
    name: def.name,
    homepage: def.homepage,
    mode: 'api',
    method: 'Public search discovery (SerpApi)',
    description: def.description,
    accessNotes:
      `No public API or feed, and we never fetch the site itself. With SERPAPI_API_KEY set, we ask SerpApi which ${def.name} postings Google has indexed ` +
      `(Google Jobs and a "site:" search) and link to the original posting. Without the key, or when SerpApi is unavailable, we add search links that open the site.`,
    requiresCredentials: ['SERPAPI_API_KEY'],
    missingCredentials: () => (env.SERPAPI_API_KEY ? [] : ['SERPAPI_API_KEY']),
    regions: def.regions,
    internshipFocused: def.internshipFocused,
    isConfigured: () => Boolean(env.SERPAPI_API_KEY),
    externalLinks: def.links,
    async search(q, ctx) {
      const { http } = ctx;
      const phrases = searchPhrases(q);
      // Google Jobs: the same plan and request parameters as the Google Jobs source,
      // so all five boards (and that source) share one cached SerpApi call per combination.
      const jobsPlan = planSearches(phrases, planLocations(q, DEFAULT_LOCATION), env.SEARCH_QUERY_BUDGET);
      // "site:" searches do not depend on the country: one per phrase (roles first), within their own budget.
      const ordered = allPhrases(phrases);
      const sitePhrases = ordered.slice(0, env.SERPAPI_SITE_QUERY_BUDGET);
      const siteSkipped = ordered.slice(env.SERPAPI_SITE_QUERY_BUDGET).map((p) => `site search: ${p}`);
      const siteQueries = sitePhrases.flatMap((phrase) => (def.siteDomains ?? def.domains).map((d) => `site:${d} ${boardTerm(phrase)}`));
      // Every query runs on its own: a failing one keeps the listings of the others.
      const [jobsRun, siteRun] = await Promise.all([
        runPlan(def.key, jobsPlan.items, (p) => (p.location ? `Google Jobs: ${p.phrase} · ${p.location}` : `Google Jobs: ${p.phrase}`), async (p) => {
          const page = await serpSearch<GoogleJobsResponse>(googleJobsParams(q, p.phrase, p.location), http);
          return (page.jobs_results ?? []).map((j) => fromGoogleJobs(def, j as SerpJobsResult));
        }, 3),
        // Site searches run one domain at a time: Google ignores "(site:a OR site:b)" here.
        runPlan(def.key, siteQueries, (query) => query, async (query) => {
          const page = await serpSearch<{ organic_results?: SerpOrganicResult[]; error?: string }>({ engine: 'google', q: query, num: 20, hl: 'en' }, http);
          return (page.organic_results ?? []).map((r) => fromOrganic(def, r));
        }, 2),
      ]);
      reportCoverage(ctx, jobsPlan, { skipped: siteSkipped, failed: [...jobsRun.failed, ...siteRun.failed] });
      const total = jobsPlan.items.length + siteQueries.length;
      const candidates = settle({ results: [...jobsRun.results, ...siteRun.results], failed: [...jobsRun.failed, ...siteRun.failed], firstError: jobsRun.firstError ?? siteRun.firstError }, total);
      const out: RawJob[] = [];
      const seenUrl = new Set<string>();
      const seenRole = new Set<string>();
      for (const job of candidates) {
        if (!job || !withinDays(job.postedAt, q.postedWithinDays) || namesPastSeason(job.title)) continue;
        const url = canonicalizeUrl(job.applyUrl);
        const role = `${normalizeForKey(job.title)}|${normalizeForKey(job.company)}`;
        if (seenUrl.has(url) || seenRole.has(role)) continue;
        seenUrl.add(url);
        seenRole.add(role);
        out.push(job);
      }
      return out;
    },
  };
}

const google = (site: string, q: string) => `https://www.google.com/search?q=${enc(`site:${site} ${q}`)}`;
/** The user's first roles as search phrases (all roles are searched; links are kept to a useful few). */
const linkRoles = (q: SearchQuery, n = 2) => rolePhrases(q).slice(0, n);
/** " Germany" for a Google search when the user picked countries (the first one), else nothing. */
const where = (q: SearchQuery) => (q.countries[0] ? ` ${q.countries[0]}` : '');
const isSoftware = (p: string) => /software (engineer|developer|development)/i.test(p);

export const boardSources: SourceAdapter[] = [
  makeBoard({
    key: 'hiringcafe',
    name: 'HiringCafe',
    homepage: 'https://hiringcafe.com/',
    description: 'Job search engine that indexes company career pages.',
    regions: ['Worldwide'],
    // The site lives at hiringcafe.com; hiring.cafe is accepted too.
    domains: ['hiringcafe.com', 'hiring.cafe'],
    siteDomains: ['hiringcafe.com'],
    posting: /^\/(viewjob|job|jobs)\/[^/]+/i,
    links: (q) =>
      linkRoles(q).map((t) => ({
        label: `HiringCafe: "${t} intern"`,
        url: `https://hiringcafe.com/?searchState=${enc(JSON.stringify({ searchQuery: `${t} intern` }))}`,
      })),
  }),
  makeBoard({
    key: 'welcometothejungle',
    name: 'Welcome to the Jungle',
    homepage: 'https://www.welcometothejungle.com/',
    description: 'Startup and tech jobs, strong in France and Europe.',
    regions: ['Europe', 'France', 'United States'],
    domains: ['welcometothejungle.com'],
    posting: /^\/[a-z]{2}(-[a-z]{2})?\/companies\/[^/]+\/jobs\/[^/]+/i,
    companyFromPath: /\/companies\/([^/]+)\//i,
    links: (q) =>
      linkRoles(q).map((t) => ({
        label: `Welcome to the Jungle: "${t}" (internships)`,
        url: `https://www.welcometothejungle.com/en/jobs?query=${enc(t)}&refinementList%5Bcontract_type%5D%5B%5D=internship`,
      })),
  }),
  makeBoard({
    key: 'wellfound',
    name: 'Wellfound',
    homepage: 'https://wellfound.com/',
    description: 'Startup jobs (formerly AngelList Talent).',
    regions: ['Worldwide'],
    domains: ['wellfound.com'],
    posting: /^\/(company\/[^/]+\/)?jobs\/\d+[^/]*/i,
    companyFromPath: /\/company\/([^/]+)\//i,
    // Wellfound's own search needs a login, so the role- and country-specific search is a Google
    // "site:" search of its public job pages; its software engineer role page is added for those roles.
    links: (q) => [
      ...linkRoles(q).map((t) => ({ label: `Wellfound via Google: "${t} intern"${where(q)}`, url: google('wellfound.com/jobs', `"${t} intern"${where(q)}`) })),
      ...(linkRoles(q).some(isSoftware) ? [{ label: 'Wellfound: software engineer roles', url: 'https://wellfound.com/role/r/software-engineer' }] : []),
    ],
  }),
  makeBoard({
    key: 'ycombinator',
    name: 'Y Combinator – Work at a Startup',
    homepage: 'https://www.workatastartup.com/',
    description: 'Jobs and internships at YC-funded startups.',
    regions: ['United States', 'Remote', 'Worldwide'],
    domains: ['ycombinator.com', 'workatastartup.com'],
    // Google returns YC postings for workatastartup.com; a ycombinator.com site search found none.
    siteDomains: ['workatastartup.com'],
    // ycombinator.com/companies/<co>/jobs/<id>-<slug> and workatastartup.com/jobs/<id>
    posting: /^\/(companies\/[^/]+\/jobs\/[^/]+|jobs\/\d+[^/]*)/i,
    companyFromPath: /\/companies\/([^/]+)\/jobs\//i,
    links: (q) => [
      ...linkRoles(q).map((t) => ({ label: `Work at a Startup via Google: "${t} intern"`, url: google('workatastartup.com/jobs', `"${t} intern"`) })),
      { label: 'Work at a Startup: internships', url: 'https://www.workatastartup.com/jobs?jobType=internship' },
      ...(linkRoles(q).some(isSoftware) ? [{ label: 'YC jobs: software engineer', url: 'https://www.ycombinator.com/jobs/role/software-engineer' }] : []),
    ],
  }),
  makeBoard({
    key: 'startupjobs',
    name: 'Startup.jobs',
    homepage: 'https://startup.jobs/',
    description: 'Startup job board.',
    regions: ['Worldwide'],
    domains: ['startup.jobs'],
    // startup.jobs/<title>-<company>-<numeric id>
    posting: /^\/[a-z0-9-]+-\d{4,}\/?$/i,
    links: (q) => linkRoles(q).map((t) => ({ label: `Startup.jobs: "${t} intern"`, url: `https://startup.jobs/?q=${enc(`${t} intern`)}` })),
  }),
];
