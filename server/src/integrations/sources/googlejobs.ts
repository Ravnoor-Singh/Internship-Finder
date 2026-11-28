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
import { withinDays, type RawJob, type SourceAdapter } from './types.js';

interface SerpJob {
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

/** Picks the most "original" apply link: employer site first, then well-known boards. */
function bestApplyLink(opts: SerpJob['apply_options'] = []): string | undefined {
  if (!opts.length) return undefined;
  const boards = /linkedin|indeed|glassdoor|ziprecruiter|monster|naukri|foundit|internshala|wellfound|simplyhired|talent\.com|jooble|bebee/i;
  return (opts.find((o) => !boards.test(o.link)) ?? opts[0]).link;
}

export const googlejobs: SourceAdapter = {
  key: 'googlejobs',
  name: 'Google Jobs (SerpAPI)',
  homepage: 'https://serpapi.com/google-jobs-api',
  mode: 'search-api',
  description: 'Searches Google Jobs through SerpAPI, which surfaces listings from LinkedIn, Indeed, Glassdoor, Naukri, company career sites and more.',
  accessNotes: 'Permitted search provider. Requires SERPAPI_API_KEY (SEARCH_API_KEY also works). Each result keeps the original apply links Google returns.',
  requiresCredentials: ['SERPAPI_API_KEY'],
  missingCredentials: () => (env.SEARCH_API_KEY ? [] : ['SERPAPI_API_KEY (or SEARCH_API_KEY)']),
  regions: ['Worldwide'],
  isConfigured: () => Boolean(env.SEARCH_API_KEY),
  async search(q, { http }) {
    const locations = [...q.countries.slice(0, 2)];
    if (!locations.length) locations.push('India');
    const out: RawJob[] = [];
    const seen = new Set<string>();
    for (const query of q.queries.slice(0, 3)) {
      for (const location of locations) {
        const term = q.internshipFocus && !/intern/i.test(query) ? `${query} internship` : query;
        const url =
          `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(term)}` +
          `&location=${encodeURIComponent(location)}&api_key=${encodeURIComponent(env.SEARCH_API_KEY)}`;
        const data = await http.getJson<{ jobs_results?: SerpJob[]; error?: string }>(url, { cacheTtlSec: 6 * 3600, timeoutMs: 30000 });
        if (data.error && !data.jobs_results) {
          if (/hasn't returned any results/i.test(data.error)) continue;
          throw new Error(`SerpAPI: ${data.error}`);
        }
        for (const j of data.jobs_results ?? []) {
          if (seen.has(j.job_id)) continue;
          seen.add(j.job_id);
          const applyUrl = bestApplyLink(j.apply_options) ?? j.share_link;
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
            countries: geo.countries.length ? geo.countries : [location],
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
            via: j.via?.replace(/^via\s+/i, ''),
          });
        }
      }
    }
    return out;
  },
};
