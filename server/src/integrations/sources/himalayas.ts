import pLimit from 'p-limit';
import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferExperienceLevel, looksLikeInternship, parseDate, type Period } from '../../utils/jobParse.js';
import { allPhrases, searchPhrases } from './searchPlan.js';
import { expectList } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface HimalayasJob {
  title: string;
  excerpt?: string;
  companyName: string;
  companySlug?: string;
  companyLogo?: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string;
  currency?: string;
  seniority?: string[];
  locationRestrictions?: string[];
  categories?: string[];
  description?: string;
  pubDate?: number;
  expiryDate?: number;
  applicationLink: string;
  guid: string;
}

const CACHE_SEC = 2 * 3600;
const PAGE_SIZE = 20;
const MAX_INTERN_PAGES = 9;

const PERIODS: Record<string, Period> = { annual: 'year', yearly: 'year', monthly: 'month', hourly: 'hour', weekly: 'week' };

export const himalayas: SourceAdapter = {
  key: 'himalayas',
  name: 'Himalayas',
  homepage: 'https://himalayas.app/',
  mode: 'api',
  description: 'Remote jobs (including internships) from the public Himalayas job search API.',
  accessNotes: 'Official public jobs API (/jobs/api/search). Results link to the original Himalayas listing. Cached for 2 hours.',
  regions: ['Remote'],
  cacheSec: CACHE_SEC,
  isConfigured: () => true,
  async search(q, { http, report }) {
    const get = (params: Record<string, string>) =>
      http.getJson<{ jobs?: HimalayasJob[]; totalCount?: number }>(`https://himalayas.app/jobs/api/search?${new URLSearchParams(params)}`, { cacheTtlSec: CACHE_SEC });
    const limit = pLimit(3);
    const searches = allPhrases(searchPhrases(q)).slice(0, 3).map((phrase) => limit(async () => expectList((await get({ q: phrase })).jobs, 'himalayas.app')));
    if (q.internshipFocus) {
      // The API's own internship filter, for people in the user's countries (it includes worldwide roles).
      for (const country of q.countries.length ? q.countries.slice(0, 2) : [undefined]) {
        const intern = { employment_type: 'Intern', ...(country ? { country } : {}) };
        searches.push(
          limit(() => get(intern)).then(async (first) => {
            const allPages = Math.ceil((first.totalCount ?? 0) / PAGE_SIZE);
            const pages = Math.min(allPages, MAX_INTERN_PAGES);
            if (pages < allPages) report?.({ partial: true });
            const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => limit(() => get({ ...intern, page: String(i + 2) }))));
            return [first, ...rest].flatMap((d) => expectList(d.jobs, 'himalayas.app'));
          }),
        );
      }
    }
    const seen = new Set<string>();
    const out: RawJob[] = [];
    for (const j of (await Promise.all(searches)).flat()) {
          if (seen.has(j.guid)) continue;
          seen.add(j.guid);
          if (!isRelevant(q, j.title, j.categories, j.excerpt)) continue;
          const postedAt = parseDate(j.pubDate);
          if (!withinDays(postedAt, q.postedWithinDays)) continue;
          const restrictions = j.locationRestrictions ?? [];
          const geo = parseLocation(restrictions.join(', '));
          const isIntern = looksLikeInternship(j.title, j.employmentType) || /intern/i.test(j.employmentType ?? '');
          const hasPay = (j.minSalary ?? 0) > 0 || (j.maxSalary ?? 0) > 0;
          out.push({
            externalId: j.guid,
            title: decodeEntities(j.title),
            company: j.companyName,
            companyLogo: j.companyLogo,
            companyUrl: j.companySlug ? `https://himalayas.app/companies/${j.companySlug}` : undefined,
            description: htmlToText(j.description) || j.excerpt || '',
            location: restrictions.length ? `Remote (${restrictions.join(', ')})` : 'Remote (worldwide)',
            countries: geo.countries,
            workMode: 'remote',
            remoteScope: restrictions.length ? 'restricted' : 'worldwide',
            remoteRegions: geo.regions,
            employmentType: isIntern ? 'internship' : (j.employmentType ?? 'unknown').toLowerCase(),
            isInternship: isIntern,
            experienceLevel: isIntern ? 'internship' : inferExperienceLevel(j.title, (j.seniority ?? []).join(' ')),
            stipend: hasPay
              ? {
                  min: j.minSalary ?? j.maxSalary ?? undefined,
                  max: j.maxSalary ?? j.minSalary ?? undefined,
                  currency: j.currency || 'USD',
                  period: PERIODS[(j.salaryPeriod ?? '').toLowerCase()] ?? 'year',
                  disclosed: true,
                  unpaid: false,
                }
              : { period: 'unknown', disclosed: false, unpaid: false },
            tags: j.categories ?? [],
            postedAt,
            deadline: parseDate(j.expiryDate),
            applyUrl: j.applicationLink,
            sourceUrl: j.guid,
          });
        }
    return out;
  },
};
