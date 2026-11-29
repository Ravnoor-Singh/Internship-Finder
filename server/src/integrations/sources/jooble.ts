import { env } from '../../config/env.js';
import { parseLocation } from '../../utils/geo.js';
import { inferEmploymentType, inferExperienceLevel, inferWorkMode, looksLikeInternship, parseDate, parseStipend } from '../../utils/jobParse.js';
import { htmlToText, decodeEntities } from '../../utils/text.js';
import { platformName } from './platforms.js';
import { planLocations, planSearches, reportCoverage, runPlan, searchPhrases, settle } from './searchPlan.js';
import { withinDays, type RawJob, type SourceAdapter } from './types.js';

interface JoobleJob {
  id: number | string;
  title: string;
  location?: string;
  snippet?: string;
  salary?: string;
  source?: string;
  type?: string;
  link: string;
  company?: string;
  updated?: string;
}

export const jooble: SourceAdapter = {
  key: 'jooble',
  name: 'Jooble',
  homepage: 'https://jooble.org/',
  mode: 'api',
  method: 'Aggregator API',
  description: 'Worldwide job aggregator API.',
  accessNotes: 'Official REST API. Requires JOOBLE_API_KEY (request one at jooble.org/api/about).',
  requiresCredentials: ['JOOBLE_API_KEY'],
  missingCredentials: () => (env.JOOBLE_API_KEY ? [] : ['JOOBLE_API_KEY']),
  regions: ['Worldwide'],
  isConfigured: () => Boolean(env.JOOBLE_API_KEY),
  async search(q, ctx) {
    const { http } = ctx;
    const plan = planSearches(searchPhrases(q), planLocations(q, 'India'), env.SEARCH_QUERY_BUDGET);
    // Each query runs on its own: one failing keeps the others' listings.
    const run = await runPlan(
      'jooble',
      plan.items,
      (p) => `${p.phrase} · ${p.location}`,
      async ({ phrase: keywords, location: loc }) => {
        const out: RawJob[] = [];
        const location = loc!;
        {
          const data = await http.postJson<{ jobs?: JoobleJob[] }>(
            `https://jooble.org/api/${encodeURIComponent(env.JOOBLE_API_KEY)}`,
            { keywords, location, page: 1 },
            { cacheTtlSec: 3 * 3600 },
          );
          for (const j of data.jobs ?? []) {
            const postedAt = parseDate(j.updated);
            if (!withinDays(postedAt, q.postedWithinDays)) continue;
            const title = decodeEntities(htmlToText(j.title));
            const description = htmlToText(j.snippet);
            const geo = parseLocation(j.location);
            const isIntern = looksLikeInternship(title, j.type);
            out.push({
              externalId: String(j.id),
              title,
              company: j.company || 'Unknown company',
              description,
              location: j.location ?? '',
              countries: geo.countries.length ? geo.countries : [location],
              workMode: inferWorkMode(title, j.location, description),
              employmentType: isIntern ? 'internship' : inferEmploymentType(j.type, title),
              isInternship: isIntern,
              experienceLevel: inferExperienceLevel(title, description),
              stipend: parseStipend(j.salary),
              tags: [],
              postedAt,
              applyUrl: j.link,
              sourceUrl: j.link,
              via: platformName(j.source),
            });
          }
        }
        return out;
      },
      2,
    );
    reportCoverage(ctx, plan, { failed: run.failed });
    return settle(run, plan.items.length);
  },
};
