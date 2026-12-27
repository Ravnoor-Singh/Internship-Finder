import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { UpstreamError, type UpstreamErrorKind } from '../../utils/http.js';
import { parseLocation } from '../../utils/geo.js';
import { inferDuration, inferWorkMode, parseDate, parseStipend } from '../../utils/jobParse.js';
import { rolePhrases } from './searchPlan.js';
import { isRelevant, type RawJob, type SearchQuery, type SourceAdapter } from './types.js';

/**
 * Websites read by the separate Python service (scraper-service/, Scrapling).
 * One adapter per website, so each has its own health status. The service
 * returns a site's whole internship list: no role, skill or user data is sent.
 * Which sites may be read, and why, is in docs/source-compliance-matrix.md.
 */

/** Mirrors scraper-service/app/models.py. */
interface ScrapedListing {
  externalId: string;
  title: string;
  company: string;
  companyUrl?: string | null;
  description?: string;
  location?: string;
  tags?: string[];
  postedAt?: string | null;
  deadline?: string | null;
  applyUrl: string;
}
interface ScrapeResponse {
  ok: boolean;
  cached?: boolean;
  partial?: boolean;
  checkedAt?: string | null;
  jobs?: ScrapedListing[];
  error?: { code: string; message: string } | null;
}

const KIND: Record<string, UpstreamErrorKind> = {
  not_permitted: 'not_permitted',
  blocked: 'blocked',
  rate_limited: 'rate_limit',
  timeout: 'timeout',
  unavailable: 'network',
  structure_changed: 'structure_changed',
};

/** Users see these messages, so the service's internal address is left out. */
function withoutAddress(err: unknown): never {
  if (!(err instanceof UpstreamError)) throw err;
  throw new UpstreamError(err.message.replaceAll(new URL(env.SCRAPLING_SERVICE_URL!).hostname, 'the scraping service'), err.kind, err.upstreamStatus);
}

const missing = () => (['SCRAPLING_SERVICE_URL', 'SCRAPLING_SERVICE_TOKEN'] as const).filter((k) => !env[k]);

function toRawJob(j: ScrapedListing): RawJob {
  const description = j.description ?? '';
  const location = j.location ?? '';
  const geo = parseLocation(location);
  const stated = inferWorkMode(j.title, location);
  // These boards write "Anywhere" for remote roles.
  const mode = stated === 'unknown' && geo.worldwide ? 'remote' : stated;
  return {
    externalId: j.externalId,
    title: j.title,
    company: j.company,
    companyUrl: j.companyUrl ?? undefined,
    description,
    location,
    countries: geo.countries,
    workMode: mode,
    remoteScope: mode !== 'remote' ? 'unknown' : geo.countries.length || geo.regions.length ? 'restricted' : geo.worldwide ? 'worldwide' : 'unknown',
    remoteRegions: geo.regions,
    employmentType: 'internship',
    isInternship: true,
    experienceLevel: 'internship',
    duration: inferDuration(description),
    // Only a line that talks about pay is read, so other numbers are never taken for a stipend.
    stipend: parseStipend(description.split('\n').find((l) => /\b(stipend|salary|compensation)\b/i.test(l) && /\d|unpaid/i.test(l))),
    tags: j.tags ?? [],
    postedAt: parseDate(j.postedAt ?? undefined),
    deadline: parseDate(j.deadline ?? undefined),
    applyUrl: j.applyUrl,
    sourceUrl: j.applyUrl,
  };
}

function scraped(def: Pick<SourceAdapter, 'key' | 'name' | 'homepage' | 'description' | 'regions'> & { search: (phrase: string) => string }): SourceAdapter {
  const { search, ...rest } = def;
  return {
    ...rest,
    mode: 'scrape',
    accessNotes: `Public pages of ${def.name}, read politely (robots.txt obeyed, one request a second, at most once an hour) because the site allows it. Each result links to the original posting.`,
    requiresCredentials: ['SCRAPLING_SERVICE_URL', 'SCRAPLING_SERVICE_TOKEN'],
    missingCredentials: missing,
    internshipFocused: true,
    cacheSec: 3600,
    isConfigured: () => !missing().length,
    externalLinks: (q: SearchQuery) => rolePhrases(q).slice(0, 2).map((p) => ({ label: `${def.name}: "${p} intern"`, url: search(`${p} intern`) })),
    async search(q, { http, report }) {
      const res = await http.postJson<ScrapeResponse>(
        `${env.SCRAPLING_SERVICE_URL}/v1/scrape/${def.key}`,
        { maxAgeDays: q.postedWithinDays, limit: 100 },
        // Not cached here: the service keeps good answers for an hour and pauses after failures.
        { timeoutMs: env.SCRAPLING_SERVICE_TIMEOUT_MS, headers: { Authorization: `Bearer ${env.SCRAPLING_SERVICE_TOKEN}`, 'X-Request-Id': crypto.randomUUID() } },
      ).catch(withoutAddress);
      report?.({ parsed: res.jobs?.length ?? 0, cached: Boolean(res.cached), partial: Boolean(res.partial), readAt: parseDate(res.checkedAt ?? undefined) });
      if (!res.ok) throw new UpstreamError(res.error?.message ?? `${def.name} could not be read`, KIND[res.error?.code ?? ''] ?? 'http');
      if (!Array.isArray(res.jobs)) throw new UpstreamError('Unexpected response from the scraping service', 'malformed');
      return res.jobs.map(toRawJob).filter((j) => isRelevant(q, j.title, j.tags, j.description));
    },
  };
}

export const scrapedSources: SourceAdapter[] = [
  scraped({
    key: 'hasjob',
    name: 'Hasjob',
    homepage: 'https://hasjob.co/',
    description: "Hasgeek's job board for Indian startups, with its own internship category.",
    regions: ['India', 'Remote'],
    search: (p) => `https://hasjob.co/?q=${encodeURIComponent(p)}`,
  }),
  scraped({
    key: 'pythonorg',
    name: 'Python.org Job Board',
    homepage: 'https://www.python.org/jobs/',
    description: 'Python jobs and internships posted by employers worldwide.',
    regions: ['Worldwide'],
    search: (p) => `https://www.google.com/search?q=${encodeURIComponent(`site:python.org/jobs ${p}`)}`,
  }),
];
