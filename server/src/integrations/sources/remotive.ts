import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferEmploymentType, inferExperienceLevel, looksLikeInternship, parseDate, parseStipend } from '../../utils/jobParse.js';
import { allPhrases, searchPhrases } from './searchPlan.js';
import { expectList } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export const remotive: SourceAdapter = {
  key: 'remotive',
  name: 'Remotive',
  homepage: 'https://remotive.com/',
  mode: 'api',
  description: 'Curated remote jobs worldwide via the public Remotive API.',
  accessNotes:
    'Official public API. Terms require linking back to the Remotive listing and naming Remotive as the source; results are cached for 6 hours (Remotive asks for at most ~4 requests a day). Listings are delayed 24h by Remotive.',
  regions: ['Remote'],
  cacheSec: 6 * 3600,
  isConfigured: () => true,
  async search(q, { http }) {
    const terms = allPhrases(searchPhrases(q)).slice(0, 3);
    const seen = new Set<number>();
    const out: RawJob[] = [];
    for (const term of terms) {
      const data = await http.getJson<{ jobs: RemotiveJob[] }>(
        `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=100`,
        { cacheTtlSec: 6 * 3600 },
      );
      for (const j of expectList(data.jobs, 'remotive.com')) {
        if (seen.has(j.id)) continue;
        seen.add(j.id);
        if (!isRelevant(q, j.title, j.tags, j.category)) continue;
        const postedAt = parseDate(j.publication_date);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const geo = parseLocation(j.candidate_required_location);
        const isIntern = looksLikeInternship(j.title, j.job_type);
        out.push({
          externalId: String(j.id),
          title: decodeEntities(j.title.trim()),
          company: j.company_name.trim(),
          companyLogo: j.company_logo,
          description: htmlToText(j.description),
          location: j.candidate_required_location || 'Remote',
          countries: geo.countries,
          workMode: 'remote',
          remoteScope: geo.worldwide ? 'worldwide' : geo.countries.length || geo.regions.length ? 'restricted' : 'unknown',
          remoteRegions: geo.regions,
          employmentType: isIntern ? 'internship' : inferEmploymentType(j.job_type, j.title),
          isInternship: isIntern,
          experienceLevel: inferExperienceLevel(j.title),
          stipend: parseStipend(j.salary),
          tags: j.tags ?? [],
          postedAt,
          applyUrl: j.url,
          sourceUrl: j.url,
        });
      }
    }
    return out;
  },
};
