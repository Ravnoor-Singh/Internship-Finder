import { XMLParser } from 'fast-xml-parser';
import { htmlToText, decodeEntities } from '../../utils/text.js';
import { parseLocation } from '../../utils/geo.js';
import { inferEmploymentType, inferExperienceLevel, looksLikeInternship, parseDate } from '../../utils/jobParse.js';
import { UpstreamError } from '../../utils/http.js';
import { isRelevant, withinDays, type RawJob, type SourceAdapter } from './types.js';

interface RssItem {
  title?: string;
  region?: string;
  category?: string;
  type?: string;
  description?: string;
  pubDate?: string;
  guid?: string | { '#text': string };
  link?: string;
  'media:content'?: { '@_url'?: string };
}

const FEEDS = [
  'https://weworkremotely.com/remote-jobs.rss',
  'https://weworkremotely.com/categories/remote-programming-jobs.rss',
];

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

export const weworkremotely: SourceAdapter = {
  key: 'weworkremotely',
  name: 'We Work Remotely',
  homepage: 'https://weworkremotely.com/',
  mode: 'feed',
  description: 'Remote jobs from the official We Work Remotely RSS feeds.',
  accessNotes: 'Public RSS feeds published by We Work Remotely. Each result links to the original listing. Cached for 1 hour and filtered locally.',
  regions: ['Remote'],
  cacheSec: 3600,
  isConfigured: () => true,
  async search(q, { http }) {
    const out: RawJob[] = [];
    const seen = new Set<string>();
    for (const feed of FEEDS) {
      const xml = await http.getText(feed, { cacheTtlSec: 3600 });
      const doc = parser.parse(xml);
      if (doc?.rss?.channel === undefined) throw new UpstreamError('weworkremotely.com answered without its job feed', 'structure_changed');
      const items: RssItem[] = [].concat(doc.rss.channel.item ?? []);
      for (const it of items) {
        const link = it.link ?? (typeof it.guid === 'string' ? it.guid : it.guid?.['#text']);
        if (!link || seen.has(link) || !it.title) continue;
        seen.add(link);
        const full = decodeEntities(String(it.title));
        const idx = full.indexOf(':');
        const company = idx > 0 ? full.slice(0, idx).trim() : 'Unknown company';
        const title = idx > 0 ? full.slice(idx + 1).trim() : full;
        if (!isRelevant(q, title, [it.category ?? ''])) continue;
        const postedAt = parseDate(it.pubDate);
        if (!withinDays(postedAt, q.postedWithinDays)) continue;
        const region = it.region ? String(it.region) : '';
        const geo = parseLocation(region);
        const isIntern = looksLikeInternship(title, it.type);
        out.push({
          externalId: link,
          title,
          company,
          companyLogo: it['media:content']?.['@_url'],
          description: htmlToText(it.description),
          location: region ? `Remote (${region})` : 'Remote',
          countries: geo.countries,
          workMode: 'remote',
          remoteScope: !region || geo.worldwide ? 'worldwide' : 'restricted',
          remoteRegions: geo.regions,
          employmentType: isIntern ? 'internship' : inferEmploymentType(it.type, title),
          isInternship: isIntern,
          experienceLevel: inferExperienceLevel(title),
          stipend: { period: 'unknown', disclosed: false, unpaid: false },
          tags: it.category ? [String(it.category)] : [],
          postedAt,
          applyUrl: link,
          sourceUrl: link,
        });
      }
    }
    return out;
  },
};
