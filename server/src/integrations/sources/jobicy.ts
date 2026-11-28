import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferEmploymentType, inferExperienceLevel, looksLikeInternship, parseDate } from '../../utils/jobParse.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  companyLogo?: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobExcerpt?: string;
  jobDescription?: string;
  pubDate?: string;
  annualSalaryMin?: number | string;
  annualSalaryMax?: number | string;
  salaryCurrency?: string;
}

export const jobicy: SourceAdapter = {
  key: 'jobicy',
  name: 'Jobicy',
  homepage: 'https://jobicy.com/',
  mode: 'api',
  description: 'Remote jobs from the public Jobicy jobs API.',
  accessNotes: 'Official public API. Jobicy must be credited with a link and application buttons must point to the original job URL. Cached for 2 hours.',
  regions: ['Remote'],
  isConfigured: () => true,
  async search(q, { http }) {
    const tags = [...new Set(q.queries.slice(0, 3).map((s) => s.toLowerCase().replace(/\s+intern(ship)?$/, '')))];
    const seen = new Set<number>();
    const out: RawJob[] = [];
    for (const tag of tags) {
      const data = await http.getJson<{ jobs?: JobicyJob[] }>(
        `https://jobicy.com/api/jobs?count=50&tag=${encodeURIComponent(tag)}`,
        { cacheTtlSec: 2 * 3600 },
      );
      for (const j of data.jobs ?? []) {
        if (seen.has(j.id)) continue;
        seen.add(j.id);
        const title = decodeEntities(j.jobTitle);
        if (!isRelevant(q, title, j.jobIndustry, j.jobExcerpt)) continue;
        const postedAt = parseDate(j.pubDate);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const geo = parseLocation(j.jobGeo);
        const types = (j.jobType ?? []).join(' ');
        const isIntern = looksLikeInternship(title, types, j.jobLevel);
        const min = Number(j.annualSalaryMin) || undefined;
        const max = Number(j.annualSalaryMax) || undefined;
        out.push({
          externalId: String(j.id),
          title,
          company: decodeEntities(j.companyName),
          companyLogo: j.companyLogo,
          description: htmlToText(j.jobDescription) || decodeEntities(j.jobExcerpt ?? ''),
          location: j.jobGeo ? `Remote (${j.jobGeo})` : 'Remote',
          countries: geo.countries,
          workMode: 'remote',
          remoteScope: !j.jobGeo || geo.worldwide ? 'worldwide' : 'restricted',
          remoteRegions: geo.regions,
          employmentType: isIntern ? 'internship' : inferEmploymentType(types, title),
          isInternship: isIntern,
          experienceLevel: isIntern ? 'internship' : inferExperienceLevel(title, j.jobLevel),
          stipend:
            min || max
              ? { min: min ?? max, max: max ?? min, currency: j.salaryCurrency || 'USD', period: 'year', disclosed: true, unpaid: false }
              : { period: 'unknown', disclosed: false, unpaid: false },
          tags: j.jobIndustry ?? [],
          postedAt,
          applyUrl: j.url,
          sourceUrl: j.url,
        });
      }
    }
    return out;
  },
};
