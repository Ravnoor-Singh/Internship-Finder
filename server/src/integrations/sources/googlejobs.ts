import { env } from '../../config/env.js';
import { parseLocation } from '../../utils/geo.js';
import {
  inferDuration,
  inferEmploymentType,
  inferExperienceLevel,
  inferWorkMode,
  looksLikeInternship,
  parseRelativeDate,
  parseStipend,
} from '../../utils/jobParse.js';
import { platformName } from './platforms.js';
import { planLocations, planSearches, reportCoverage, rolePhrases } from './searchPlan.js';
import { serpSearch } from './serpapi.js';
import { withinDays, type RawJob, type SearchQuery, type SourceAdapter } from './types.js';

export interface SerpJob {
  job_id: string;
  title: string;
  company_name: string;
  location?: string;
  via?: string;
  description?: string;
  thumbnail?: string;
  share_link?: string;
  detected_extensions?: { posted_at?: string; schedule_type?: string; work_from_home?: boolean; salary?: string };
  apply_options?: { title: string; link: string }[];
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * Picks the most "original" apply link. Google lists the employer's own page
 * and the boards that carry the listing, but also unrelated re-posting sites,
 * so we never just take "any link that is not a big board":
 * 1. the employer's own page (an option named after the company),
 * 2. the platform Google credits the listing to ("via Internshala"),
 * 3. Google's first option.
 */
export function bestApplyLink(opts: SerpJob['apply_options'] = [], company = '', via?: string): string | undefined {
  if (!opts.length) return undefined;
  const c = squash(company);
  const employer = c.length >= 3 ? opts.find((o) => squash(o.title ?? '') === c || squash(o.title ?? '').startsWith(c)) : undefined;
  if (employer) return employer.link;
  if (via) {
    const credited = opts.find((o) => platformName(o.title) === via || platformName(hostOf(o.link)) === via);
    if (credited) return credited.link;
  }
  return opts[0].link;
}

/** Google Jobs is searched for this country when the user picked none (the app's home market). */
export const DEFAULT_LOCATION = 'India';

export interface GoogleJobsResponse {
  jobs_results?: SerpJob[];
  error?: string;
}

/**
 * The Google Jobs request for one role and location. Google Jobs (this source)
 * and the five startup boards build it the same way, so their identical
 * requests share one cached SerpApi call.
 */
export function googleJobsParams(q: SearchQuery, phrase: string, location: string | undefined) {
  const term = q.internshipFocus && !/intern/i.test(phrase) ? `${phrase} internship` : phrase;
  return { engine: 'google_jobs', q: term, location, hl: 'en' };
}

export const googlejobs: SourceAdapter = {
  key: 'googlejobs',
  name: 'Google Jobs (SerpAPI)',
  homepage: 'https://serpapi.com/google-jobs-api',
  mode: 'api',
  method: 'Aggregator API',
  description: 'Searches Google Jobs through SerpAPI, which surfaces listings from LinkedIn, Indeed, Glassdoor, Naukri, company career sites and more.',
  accessNotes: 'Permitted search provider. Requires SERPAPI_API_KEY. Each result keeps the original apply links Google returns.',
  requiresCredentials: ['SERPAPI_API_KEY'],
  missingCredentials: () => (env.SERPAPI_API_KEY ? [] : ['SERPAPI_API_KEY']),
  regions: ['Worldwide'],
  isConfigured: () => Boolean(env.SERPAPI_API_KEY),
  async search(q, ctx) {
    // Every selected role x country, within the request budget (what is left out is reported).
    const plan = planSearches(rolePhrases(q), planLocations(q, DEFAULT_LOCATION), env.SEARCH_QUERY_BUDGET);
    reportCoverage(ctx, plan);
    const out: RawJob[] = [];
    const seen = new Set<string>();
    for (const { phrase, location } of plan.items) {
      const data = await serpSearch<GoogleJobsResponse>(googleJobsParams(q, phrase, location), ctx.http);
      for (const j of data.jobs_results ?? []) {
        if (seen.has(j.job_id)) continue;
        seen.add(j.job_id);
        const via = platformName(j.via);
        // Only a real posting link counts. Google's own share link is a search page, not a listing.
        const applyUrl = bestApplyLink(j.apply_options, j.company_name, via);
        if (!applyUrl) continue;
        const ext = j.detected_extensions ?? {};
        const postedAt = parseRelativeDate(ext.posted_at);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const geo = parseLocation(j.location);
        const description = j.description ?? '';
        const mode = ext.work_from_home ? 'remote' : inferWorkMode(j.location, description.slice(0, 1500));
        const isIntern = looksLikeInternship(j.title, ext.schedule_type);
        out.push({
          externalId: j.job_id,
          title: j.title,
          company: j.company_name,
          companyLogo: j.thumbnail,
          description,
          location: j.location ?? '',
          countries: geo.countries.length ? geo.countries : location ? [location] : [],
          workMode: mode,
          remoteScope: mode === 'remote' ? (geo.worldwide ? 'worldwide' : 'restricted') : 'unknown',
          remoteRegions: geo.regions,
          employmentType: isIntern ? 'internship' : inferEmploymentType(ext.schedule_type, j.title),
          isInternship: isIntern,
          experienceLevel: inferExperienceLevel(j.title, description.slice(0, 2000)),
          duration: inferDuration(description),
          stipend: parseStipend(ext.salary),
          tags: [],
          postedAt,
          applyUrl,
          sourceUrl: j.share_link ?? applyUrl,
          via,
        });
      }
    }
    return out;
  },
};
