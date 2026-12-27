import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferEmploymentType, inferExperienceLevel, looksLikeInternship, parseDate } from '../../utils/jobParse.js';
import { expectList } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface RemoteOkJob {
  id?: string;
  slug?: string;
  position?: string;
  company?: string;
  company_logo?: string;
  logo?: string;
  tags?: string[];
  location?: string;
  salary_min?: number;
  salary_max?: number;
  date?: string;
  epoch?: number;
  description?: string;
  url?: string;
  apply_url?: string;
}

export const remoteok: SourceAdapter = {
  key: 'remoteok',
  name: 'Remote OK',
  homepage: 'https://remoteok.com/',
  mode: 'api',
  description: 'Remote tech jobs from the public Remote OK JSON feed.',
  accessNotes:
    'Official public JSON API. Terms require a followed link back to the Remote OK listing and naming Remote OK as the source. Feed is cached for 2 hours and filtered locally.',
  regions: ['Remote'],
  cacheSec: 2 * 3600,
  isConfigured: () => true,
  async search(q, { http }) {
    const data = await http.getJson<RemoteOkJob[]>('https://remoteok.com/api', { cacheTtlSec: 2 * 3600 });
    const out: RawJob[] = [];
    for (const j of expectList(data, 'remoteok.com')) {
      if (!j.id || !j.position || !j.url) continue; // first element is the legal notice
      const title = decodeEntities(j.position);
      if (!isRelevant(q, title, j.tags)) continue;
      const postedAt = parseDate(j.epoch ?? j.date);
      if (!withinDays(postedAt, q.postedWithinDays)) continue;
      const geo = parseLocation(j.location);
      const hasSalary = (j.salary_min ?? 0) > 0 || (j.salary_max ?? 0) > 0;
      const isIntern = looksLikeInternship(title, j.tags?.join(' '));
      out.push({
        externalId: String(j.id),
        title,
        company: decodeEntities(j.company ?? 'Unknown company'),
        companyLogo: j.company_logo || j.logo || undefined,
        description: htmlToText(j.description),
        location: j.location || 'Remote',
        countries: geo.countries,
        workMode: 'remote',
        remoteScope: !j.location || geo.worldwide ? 'worldwide' : 'restricted',
        remoteRegions: geo.regions,
        employmentType: isIntern ? 'internship' : inferEmploymentType(undefined, title),
        isInternship: isIntern,
        experienceLevel: inferExperienceLevel(title),
        stipend: hasSalary
          ? { min: j.salary_min || j.salary_max, max: j.salary_max || j.salary_min, currency: 'USD', period: 'year', disclosed: true, unpaid: false, raw: 'Remote OK salary (USD/year)' }
          : { period: 'unknown', disclosed: false, unpaid: false },
        tags: j.tags ?? [],
        postedAt,
        applyUrl: j.url.replace('remoteOK.com', 'remoteok.com'),
        sourceUrl: j.url.replace('remoteOK.com', 'remoteok.com'),
      });
    }
    return out;
  },
};
