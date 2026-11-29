import { env } from '../../config/env.js';
import { parseLocation } from '../../utils/geo.js';
import { inferDuration, inferEmploymentType, inferExperienceLevel, inferWorkMode, looksLikeInternship, parseDate } from '../../utils/jobParse.js';
import { decodeEntities } from '../../utils/text.js';
import { planSearches, reportCoverage, runPlan, searchPhrases, settle } from './searchPlan.js';
import { withinDays, type RawJob, type SourceAdapter } from './types.js';

const COUNTRY_CODES: Record<string, { cc: string; currency: string }> = {
  India: { cc: 'in', currency: 'INR' },
  'United Kingdom': { cc: 'gb', currency: 'GBP' },
  Germany: { cc: 'de', currency: 'EUR' },
  Netherlands: { cc: 'nl', currency: 'EUR' },
  France: { cc: 'fr', currency: 'EUR' },
  Singapore: { cc: 'sg', currency: 'SGD' },
  'United States': { cc: 'us', currency: 'USD' },
  Canada: { cc: 'ca', currency: 'CAD' },
  Switzerland: { cc: 'ch', currency: 'CHF' },
  Austria: { cc: 'at', currency: 'EUR' },
  Belgium: { cc: 'be', currency: 'EUR' },
  Italy: { cc: 'it', currency: 'EUR' },
  Spain: { cc: 'es', currency: 'EUR' },
  Poland: { cc: 'pl', currency: 'PLN' },
  Australia: { cc: 'au', currency: 'AUD' },
  'New Zealand': { cc: 'nz', currency: 'NZD' },
  Brazil: { cc: 'br', currency: 'BRL' },
  Mexico: { cc: 'mx', currency: 'MXN' },
  'South Africa': { cc: 'za', currency: 'ZAR' },
};

interface AdzunaJob {
  id: string;
  title: string;
  description?: string;
  company?: { display_name?: string };
  location?: { display_name?: string; area?: string[] };
  salary_min?: number;
  salary_max?: number;
  salary_is_predicted?: string | number;
  contract_time?: string;
  contract_type?: string;
  created?: string;
  redirect_url: string;
}

export const adzuna: SourceAdapter = {
  key: 'adzuna',
  name: 'Adzuna',
  homepage: 'https://www.adzuna.com/',
  mode: 'api',
  method: 'Aggregator API',
  description: 'Job search API covering India, UK, Germany, Netherlands, France, Singapore, Switzerland, US, Canada and more.',
  accessNotes:
    'Official API. Requires ADZUNA_APP_ID and ADZUNA_APP_KEY (free developer keys from developer.adzuna.com). Adzuna-estimated salaries are ignored; only advertised pay is used.',
  requiresCredentials: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  missingCredentials: () => [...(env.ADZUNA_APP_ID ? [] : ['ADZUNA_APP_ID']), ...(env.ADZUNA_APP_KEY ? [] : ['ADZUNA_APP_KEY'])],
  regions: Object.keys(COUNTRY_CODES),
  isConfigured: () => Boolean(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY),
  async search(q, ctx) {
    const { http } = ctx;
    // Adzuna only serves the countries in COUNTRY_CODES; the others are reported as unsupported.
    const selected = [...new Set(q.countries)];
    const unsupported = selected.filter((c) => !COUNTRY_CODES[c]);
    const supported = selected.filter((c) => COUNTRY_CODES[c]);
    const plan = planSearches(searchPhrases(q), supported.length ? supported : selected.length ? [] : ['India'], env.SEARCH_QUERY_BUDGET);
    // Each query runs on its own: one failing keeps the others' listings.
    const run = await runPlan(
      'adzuna',
      plan.items,
      (p) => `${p.phrase} · ${p.location}`,
      async ({ phrase: query, location }) => {
        const out: RawJob[] = [];
        const country = location!;
        const { cc, currency } = COUNTRY_CODES[country];
        {
          const url =
            `https://api.adzuna.com/v1/api/jobs/${cc}/search/1?app_id=${encodeURIComponent(env.ADZUNA_APP_ID)}` +
            `&app_key=${encodeURIComponent(env.ADZUNA_APP_KEY)}&results_per_page=50&what=${encodeURIComponent(query)}` +
            (q.postedWithinDays ? `&max_days_old=${q.postedWithinDays}` : '') +
            '&content-type=application/json';
          const data = await http.getJson<{ results?: AdzunaJob[] }>(url, {
            cacheTtlSec: 3 * 3600,
          });
          for (const j of data.results ?? []) {
            const postedAt = parseDate(j.created);
            if (!withinDays(postedAt, q.postedWithinDays)) continue;
            const loc = j.location?.display_name ?? '';
            const geo = parseLocation(`${loc}, ${country}`);
            const title = decodeEntities(j.title);
            const description = decodeEntities(j.description ?? '');
            const predicted = String(j.salary_is_predicted ?? '0') === '1';
            const hasPay = !predicted && ((j.salary_min ?? 0) > 0 || (j.salary_max ?? 0) > 0);
            const isIntern = looksLikeInternship(title);
            out.push({
              externalId: `${cc}:${j.id}`,
              title,
              company: j.company?.display_name ?? 'Unknown company',
              description,
              location: loc,
              countries: geo.countries.length ? geo.countries : [country],
              workMode: inferWorkMode(title, description),
              remoteScope: 'unknown',
              remoteRegions: [],
              employmentType: isIntern ? 'internship' : inferEmploymentType(`${j.contract_time ?? ''} ${j.contract_type ?? ''}`, title),
              isInternship: isIntern,
              experienceLevel: inferExperienceLevel(title, description),
              duration: inferDuration(description),
              stipend: hasPay
                ? {
                    min: j.salary_min || j.salary_max,
                    max: j.salary_max || j.salary_min,
                    currency,
                    period: 'year',
                    disclosed: true,
                    unpaid: false,
                  }
                : { period: 'unknown', disclosed: false, unpaid: false },
              tags: [],
              postedAt,
              applyUrl: j.redirect_url,
              sourceUrl: j.redirect_url,
            });
          }
        }
        return out;
      },
      2,
    );
    reportCoverage(ctx, plan, { unsupported, failed: run.failed });
    return settle(run, plan.items.length);
  },
};
