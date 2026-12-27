import pLimit from 'p-limit';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import {
  inferExperienceLevel,
  inferWorkMode,
  looksLikeInternship,
  parseDate,
  parseStipend,
  type Period,
  type StipendInfo,
  type WorkMode,
} from '../../utils/jobParse.js';
import { UpstreamError, expectList, type HttpClient } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SearchQuery, type SourceAdapter } from './types.js';

/**
 * Company career boards hosted on Greenhouse, Lever and Ashby. All three
 * publish an official, unauthenticated job-board API meant for showing a
 * company's open roles elsewhere, so no scraping is involved. Many startups
 * listed on Y Combinator's Work at a Startup and on Wellfound hire through
 * these boards, so this is the permitted way to reach their internships.
 *
 * Which companies are read is configurable with COMPANY_BOARDS
 * ("greenhouse:stripe,lever:palantir,ashby:ramp"). The default list below was
 * checked against the live APIs on 28 December 2026. US employers are mostly
 * covered by the Simplify source, so the later groups favour India and Europe.
 */
export type Ats = 'greenhouse' | 'lever' | 'ashby';
export interface Board {
  ats: Ats;
  token: string;
}

export const DEFAULT_COMPANY_BOARDS = [
  'greenhouse:waymo', 'greenhouse:coinbase', 'greenhouse:stripe', 'greenhouse:databricks', 'greenhouse:figma',
  'greenhouse:airbnb', 'greenhouse:pinterest', 'greenhouse:lyft', 'greenhouse:samsara', 'greenhouse:cloudflare',
  'greenhouse:mongodb', 'greenhouse:datadog', 'greenhouse:duolingo', 'greenhouse:robinhood', 'greenhouse:scaleai',
  'greenhouse:hackerrank', 'greenhouse:brex', 'greenhouse:affirm', 'greenhouse:twitch', 'greenhouse:nuro',
  'greenhouse:groww', 'greenhouse:point72', 'greenhouse:imc', 'greenhouse:towerresearchcapital',
  'lever:palantir', 'lever:zoox', 'lever:zeta',
  'ashby:snowflake', 'ashby:ramp', 'ashby:notion', 'ashby:perplexity', 'ashby:cohere', 'ashby:modal', 'ashby:sentry',
  // Europe, India and worldwide: had open internships or graduate roles when checked.
  'greenhouse:cambridgeconsultantslimited', 'greenhouse:quberesearchandtechnologies', 'greenhouse:earlycareers-px', 'greenhouse:dvtrading',
  'greenhouse:rubrik', 'greenhouse:addepar1', 'greenhouse:verkada', 'greenhouse:jumptrading', 'greenhouse:drweng', 'greenhouse:virtu',
  'greenhouse:epicgames', 'greenhouse:davinciderivatives', 'greenhouse:asana', 'greenhouse:deliveroo', 'greenhouse:graphcore',
  'greenhouse:dropbox', 'greenhouse:dataiku', 'greenhouse:gofundme', 'lever:ekimetrics', 'lever:matchgroup',
  'ashby:mistral.ai', 'ashby:keyrock', 'ashby:the-exploration-company', 'ashby:talos-trading', 'ashby:niantic-spatial', 'ashby:hcompany',
  'ashby:remanence', 'ashby:voleon', 'ashby:blp-digital', 'ashby:certa', 'ashby:flagright.com', 'ashby:fanvue.com', 'ashby:light-inc',
  // Hire in India but had no internship open when checked: read so that new ones appear.
  'greenhouse:razorpaysoftwareprivatelimited', 'greenhouse:inmobi', 'greenhouse:druva', 'greenhouse:glance', 'greenhouse:sigmoid',
  'greenhouse:emergentlabsinc', 'greenhouse:gravitonresearchcapital', 'greenhouse:turing', 'lever:meesho',
  'ashby:sarvam', 'ashby:atlan', 'ashby:lyzr',
].join(',');

const BOARD_RE = /^(greenhouse|lever|ashby):([a-z0-9][a-z0-9._-]{0,80})$/i;

export function parseBoards(raw: string): Board[] {
  const seen = new Set<string>();
  const out: Board[] = [];
  for (const part of raw.split(',')) {
    const m = part.trim().match(BOARD_RE);
    if (!m) {
      if (part.trim()) logger.warn(`COMPANY_BOARDS: ignoring "${part.trim()}" (expected greenhouse:token, lever:token or ashby:token)`);
      continue;
    }
    const b = { ats: m[1].toLowerCase() as Ats, token: m[2].toLowerCase() };
    const k = `${b.ats}:${b.token}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(b);
    }
  }
  return out;
}

const boards = () => parseBoards(env.COMPANY_BOARDS || DEFAULT_COMPANY_BOARDS);

/** Titles that are worth considering for a student, even without a role keyword. */
const TECH_RE =
  /\b(software|engineer(ing)?|developer|full[- ]?stack|front[- ]?end|back[- ]?end|web|mobile|ios|android|data|machine learning|ml|ai|research|analyst|analytics|devops|cloud|infrastructure|security|product|design|ux|ui|quant|platform|sre)\b/i;
const NEW_GRAD_RE = /\b(new grad(uate)?|graduate|university grad|early career|entry[- ]level|junior|campus)\b/i;
const CACHE = 6 * 3600;
/** Short timeout: one slow provider must not use up the time of the whole source. */
const LIST = { cacheTtlSec: CACHE, timeoutMs: 8000 };
const MAX_DETAILS_PER_BOARD = 15;

interface Candidate {
  board: Board;
  id: string;
  title: string;
  company: string;
  location: string;
  team?: string;
  workplace?: string;
  commitment?: string;
  description?: string;
  postedAt?: Date;
  applyUrl: string;
  sourceUrl?: string;
  stipend?: StipendInfo;
  needsDetail?: boolean;
}

/* ---------- Greenhouse: boards-api.greenhouse.io ---------- */

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  updated_at?: string;
  first_published?: string;
  company_name?: string;
  departments?: { name: string }[];
  content?: string;
}

async function greenhouse(b: Board, http: HttpClient): Promise<Candidate[]> {
  const d = await http.getJson<{ jobs?: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(b.token)}/jobs`, LIST);
  return expectList(d.jobs, 'greenhouse.io').map((j) => ({
    board: b,
    id: String(j.id),
    title: decodeEntities(j.title ?? ''),
    // Some employers name the board, not the company: "Rubrik Job Board", "PhysicsX Internships".
    company: (j.company_name ?? '').replace(/\s+(job board|internships|careers)\s*$/i, '').trim() || titleCase(b.token),
    location: j.location?.name ?? '',
    team: j.departments?.map((x) => x.name).join(', '),
    postedAt: parseDate(j.first_published ?? j.updated_at),
    applyUrl: j.absolute_url,
    needsDetail: true, // the list endpoint has no description; fetched only for kept roles
  }));
}

async function greenhouseDetail(c: Candidate, http: HttpClient): Promise<void> {
  const d = await http.getJson<GhJob>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(c.board.token)}/jobs/${c.id}`, { cacheTtlSec: CACHE });
  // Greenhouse returns the description HTML entity-encoded.
  c.description = htmlToText(decodeEntities(d.content ?? ''));
}

/* ---------- Lever: api.lever.co/v0/postings ---------- */

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: { location?: string; commitment?: string; team?: string; department?: string; allLocations?: string[] };
  workplaceType?: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

const LEVER_INTERVAL: Record<string, Period> = { 'per-year-salary': 'year', 'per-month-salary': 'month', 'per-week-salary': 'week', 'per-hour-wage': 'hour' };

async function lever(b: Board, http: HttpClient): Promise<Candidate[]> {
  const d = await http.getJson<LeverJob[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(b.token)}?mode=json`, { cacheTtlSec: CACHE });
  return expectList(d, 'lever.co').map((j) => {
    const s = j.salaryRange;
    return {
      board: b,
      id: j.id,
      title: decodeEntities(j.text ?? ''),
      company: titleCase(b.token),
      location: (j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location ?? '']).filter(Boolean).join('; '),
      team: [j.categories?.department, j.categories?.team].filter(Boolean).join(', '),
      workplace: j.workplaceType,
      commitment: j.categories?.commitment,
      description: [j.descriptionPlain, j.additionalPlain].filter(Boolean).join('\n\n'),
      postedAt: parseDate(j.createdAt),
      applyUrl: j.applyUrl || j.hostedUrl,
      sourceUrl: j.hostedUrl,
      stipend:
        s && (s.min || s.max)
          ? { min: s.min ?? s.max, max: s.max ?? s.min, currency: s.currency, period: LEVER_INTERVAL[s.interval ?? ''] ?? 'unknown', disclosed: Boolean(s.currency), unpaid: false }
          : undefined,
    };
  });
}

/* ---------- Ashby: api.ashbyhq.com/posting-api/job-board ---------- */

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  department?: string;
  team?: string;
  isRemote?: boolean;
  workplaceType?: string;
  employmentType?: string;
  descriptionPlain?: string;
  publishedAt?: string;
  jobUrl: string;
  applyUrl?: string;
  compensation?: { compensationTierSummary?: string; scrapeableCompensationSalarySummary?: string };
}

async function ashby(b: Board, http: HttpClient): Promise<Candidate[]> {
  const d = await http.getJson<{ jobs?: AshbyJob[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(b.token)}?includeCompensation=true`,
    { cacheTtlSec: CACHE },
  );
  return expectList(d.jobs, 'ashbyhq.com').map((j) => {
    const pay = j.compensation?.scrapeableCompensationSalarySummary || j.compensation?.compensationTierSummary;
    return {
      board: b,
      id: j.id,
      title: decodeEntities(j.title ?? ''),
      company: titleCase(b.token),
      location: [j.location, ...(j.secondaryLocations ?? []).map((x) => x.location)].filter(Boolean).join('; '),
      team: [j.department, j.team].filter(Boolean).join(', '),
      workplace: j.isRemote ? 'remote' : j.workplaceType,
      commitment: j.employmentType,
      description: j.descriptionPlain,
      postedAt: parseDate(j.publishedAt),
      applyUrl: j.applyUrl || j.jobUrl,
      sourceUrl: j.jobUrl,
      stipend: pay ? parseStipend(pay) : undefined,
    };
  });
}

const FETCHERS: Record<Ats, (b: Board, http: HttpClient) => Promise<Candidate[]>> = { greenhouse, lever, ashby };
const ATS_NAME: Record<Ats, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' };

function titleCase(token: string): string {
  return token.replace(/\.(com|ai|io)$/, '').replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function workModeOf(c: Candidate): WorkMode {
  const w = (c.workplace ?? '').toLowerCase();
  if (w.includes('remote')) return 'remote';
  if (w.includes('hybrid')) return 'hybrid';
  if (w.includes('onsite') || w.includes('on-site') || w.includes('in office')) return 'onsite';
  return inferWorkMode(c.location, c.title);
}

/** Internships and new-grad roles in tech-adjacent teams that fit the user's query. */
export function keepCandidate(q: SearchQuery, c: Candidate): boolean {
  const intern = looksLikeInternship(c.title, c.commitment);
  const newGrad = NEW_GRAD_RE.test(c.title);
  if (!intern && !newGrad) return false;
  if (inferExperienceLevel(c.title) === 'senior') return false;
  return isRelevant(q, c.title, [c.team ?? ''], '') || TECH_RE.test(c.title) || TECH_RE.test(c.team ?? '');
}

function toRawJob(c: Candidate): RawJob {
  const intern = looksLikeInternship(c.title, c.commitment);
  const geo = parseLocation(c.location);
  const mode = workModeOf(c);
  return {
    externalId: `${c.board.ats}:${c.board.token}:${c.id}`,
    title: c.title,
    company: c.company,
    description: c.description ?? '',
    location: c.location || (mode === 'remote' ? 'Remote' : ''),
    countries: geo.countries,
    workMode: mode,
    remoteScope: mode === 'remote' ? (geo.countries.length || geo.regions.length ? 'restricted' : 'unknown') : undefined,
    remoteRegions: geo.regions,
    employmentType: intern ? 'internship' : (c.commitment ?? 'unknown').toLowerCase().replace(/\s+/g, '-'),
    isInternship: intern,
    experienceLevel: intern ? 'internship' : 'entry',
    stipend: c.stipend ?? { period: 'unknown', disclosed: false, unpaid: false },
    tags: [c.team, `via ${ATS_NAME[c.board.ats]}`].filter(Boolean) as string[],
    postedAt: c.postedAt,
    applyUrl: c.applyUrl,
    sourceUrl: c.sourceUrl ?? c.applyUrl,
  };
}

export const companyboards: SourceAdapter = {
  key: 'companyboards',
  name: 'Company career boards (Greenhouse · Lever · Ashby)',
  homepage: 'https://developers.greenhouse.io/job-board.html',
  mode: 'api',
  description:
    'Internships and new-grad roles straight from company career pages (Stripe, Rubrik, Databricks, Mistral, Groww and more), including many YC and Wellfound startups.',
  accessNotes:
    'Official public job-board APIs of Greenhouse, Lever and Ashby; no login or scraping. Only internship and new-grad roles are kept, and each links to the company’s own application page. Companies are set with COMPANY_BOARDS. Cached for 6 hours.',
  regions: ['Worldwide'],
  internshipFocused: true,
  cacheSec: CACHE,
  isConfigured: () => boards().length > 0,
  async search(q, { http, report }) {
    const list = boards();
    const limit = pLimit(12);
    const details = pLimit(8);
    let refused = false; // Greenhouse asked us to slow down: stop asking for descriptions
    const failures: string[] = [];
    const describe = async (c: Candidate) => {
      if (refused) return;
      try {
        await greenhouseDetail(c, http);
      } catch (err) {
        // The listing is still real without its description.
        if (err instanceof UpstreamError && err.kind === 'rate_limit') refused = true;
      }
    };
    const perBoard = await Promise.all(
      list.map(async (b) => {
        try {
          const jobs = await limit(async () => (await FETCHERS[b.ats](b, http)).filter((c) => keepCandidate(q, c) && withinDays(c.postedAt, q.postedWithinDays)));
          const kept = jobs.some((c) => c.needsDetail) ? jobs.slice(0, MAX_DETAILS_PER_BOARD) : jobs;
          if (kept.length < jobs.length) report?.({ partial: true });
          // Descriptions load as soon as their board answers, without waiting for the slowest board.
          await Promise.all(kept.filter((c) => c.needsDetail).map((c) => details(() => describe(c))));
          return kept;
        } catch (err) {
          // One company board being down or renamed never fails the whole source.
          failures.push(`${b.ats}:${b.token} (${(err as Error).message})`);
          return [];
        }
      }),
    );
    if (failures.length) {
      logger.warn(`Company boards skipped: ${failures.join('; ')}`);
      report?.({ partial: true });
    }
    if (failures.length === list.length && list.length) throw new Error(`All ${list.length} company boards failed to load`);
    return perBoard.flat().map(toRawJob);
  },
};
