import { env } from '../../config/env.js';
import { parseLocation } from '../../utils/geo.js';
import { inferWorkMode, parseDate } from '../../utils/jobParse.js';
import { logger } from '../../utils/logger.js';
import { expectList } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface SimplifyListing {
  id: string;
  company_name: string;
  title: string;
  category?: string;
  active: boolean;
  is_visible?: boolean;
  terms?: string[];
  date_posted?: number;
  date_updated?: number;
  url: string;
  locations?: string[];
  company_url?: string;
  sponsorship?: string;
  degrees?: string[];
}

function repos(): { repo: string; branch: string }[] {
  return env.SIMPLIFY_REPOS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [repo, branch = 'dev'] = s.split('@');
      return { repo, branch };
    })
    .filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r.repo));
}

export const simplify: SourceAdapter = {
  key: 'simplify',
  name: 'Simplify (GitHub lists)',
  homepage: 'https://simplify.jobs/',
  mode: 'feed',
  description: 'Community-maintained internship and new-grad lists published by Simplify on GitHub (mostly US and Canada).',
  accessNotes:
    'Reads the public listings.json files from the SimplifyJobs GitHub repositories (configurable with SIMPLIFY_REPOS). Only active listings are used; each links to the original employer application page. Cached for 6 hours.',
  regions: ['United States', 'Canada', 'Remote'],
  internshipFocused: true,
  cacheSec: 6 * 3600,
  isConfigured: () => repos().length > 0,
  async search(q, { http, report }) {
    const out: RawJob[] = [];
    const failures: unknown[] = [];
    for (const { repo, branch } of repos()) {
      let listings: SimplifyListing[];
      try {
        listings = expectList(
          await http.getJson<SimplifyListing[]>(`https://raw.githubusercontent.com/${repo}/${branch}/.github/scripts/listings.json`, { cacheTtlSec: 6 * 3600, timeoutMs: 60000 }),
          'github.com',
        );
      } catch (err) {
        failures.push(err);
        report?.({ partial: true });
        logger.warn(`Simplify repo ${repo} unavailable: ${(err as Error).message}`);
        continue;
      }
      const isInternRepo = /intern/i.test(repo);
      for (const l of listings) {
        if (!l.active || l.is_visible === false || !l.url) continue;
        if (!isRelevant(q, l.title, [l.category ?? ''])) continue;
        const postedAt = parseDate(l.date_posted);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const locText = (l.locations ?? []).join('; ');
        const geo = parseLocation(locText);
        const mode = inferWorkMode(locText);
        const notes = [
          l.terms?.length ? `Term: ${l.terms.join(', ')}` : '',
          l.degrees?.length ? `Degrees: ${l.degrees.join(', ')}` : '',
          l.sponsorship ? `Visa sponsorship: ${l.sponsorship}` : '',
          l.category ? `Category: ${l.category}` : '',
        ].filter(Boolean);
        out.push({
          externalId: l.id,
          title: l.title,
          company: l.company_name,
          companyUrl: l.company_url,
          description: `${l.title} at ${l.company_name}.\n${notes.join('\n')}\n\nFull description is on the employer's page (open the application link).`,
          location: locText,
          countries: geo.countries,
          workMode: mode === 'unknown' ? 'onsite' : mode,
          remoteScope: mode === 'remote' ? (geo.countries.length ? 'restricted' : 'unknown') : 'unknown',
          remoteRegions: geo.regions,
          employmentType: isInternRepo ? 'internship' : 'full-time',
          isInternship: isInternRepo,
          experienceLevel: isInternRepo ? 'internship' : 'entry',
          duration: l.terms?.join(', ') ?? '',
          stipend: { period: 'unknown', disclosed: false, unpaid: false },
          tags: [l.category ?? '', ...(l.terms ?? []), ...(l.sponsorship ? [`sponsorship:${l.sponsorship}`] : [])].filter(Boolean),
          postedAt,
          applyUrl: l.url,
          sourceUrl: `https://github.com/${repo}`,
        });
      }
    }
    if (failures.length === repos().length) throw failures[0];
    return out;
  },
};
