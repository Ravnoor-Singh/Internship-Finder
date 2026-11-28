import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferDuration, inferExperienceLevel, inferWorkMode, looksLikeInternship, parseDate } from '../../utils/jobParse.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags: string[];
  job_types: string[];
  location: string;
  created_at: number;
}

export const arbeitnow: SourceAdapter = {
  key: 'arbeitnow',
  name: 'Arbeitnow',
  homepage: 'https://www.arbeitnow.com/',
  mode: 'api',
  description: 'Jobs and internships in Germany and Europe from the free Arbeitnow job board API.',
  accessNotes: 'Free public job board API. Arbeitnow asks for a link back to its listing. First 3 pages are fetched, cached for 1 hour and filtered locally.',
  regions: ['Germany', 'Europe', 'Remote'],
  isConfigured: () => true,
  async search(q, { http }) {
    const out: RawJob[] = [];
    for (const page of [1, 2, 3]) {
      const data = await http.getJson<{ data: ArbeitnowJob[] }>(
        `https://www.arbeitnow.com/api/job-board-api?page=${page}`,
        { cacheTtlSec: 3600 },
      );
      for (const j of data.data ?? []) {
        const title = decodeEntities(j.title.replace(/\s+/g, ' ').trim());
        const types = (j.job_types ?? []).join(' ');
        if (!isRelevant(q, title, j.tags, types)) continue;
        const postedAt = parseDate(j.created_at);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const description = htmlToText(j.description);
        const geo = parseLocation(j.location);
        const isIntern = looksLikeInternship(title, types);
        const mode = j.remote ? 'remote' : inferWorkMode(title, j.location);
        out.push({
          externalId: j.slug,
          title,
          company: j.company_name,
          description,
          location: j.location || (j.remote ? 'Remote' : ''),
          countries: geo.countries,
          workMode: mode === 'unknown' ? 'onsite' : mode,
          remoteScope: j.remote ? (geo.countries.length ? 'restricted' : 'unknown') : 'unknown',
          remoteRegions: geo.regions,
          employmentType: isIntern ? 'internship' : /full/i.test(types) ? 'full-time' : /part|werkstudent|working student/i.test(types) ? 'part-time' : 'unknown',
          isInternship: isIntern,
          experienceLevel: inferExperienceLevel(title, types),
          duration: inferDuration(description),
          stipend: { period: 'unknown', disclosed: false, unpaid: false },
          tags: [...(j.tags ?? []), ...(j.job_types ?? [])],
          postedAt,
          applyUrl: j.url,
          sourceUrl: j.url,
        });
      }
      if ((data.data ?? []).length < 100) break;
    }
    return out;
  },
};
