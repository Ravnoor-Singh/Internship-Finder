import { Job, type JobDoc } from '../models/index.js';
import type { RawJob } from '../integrations/sources/types.js';
import { canonicalizeUrl, escapeRegex, isHttpUrl, jaccard, normalizeForKey, summarize } from '../utils/text.js';
import { extractSkills } from './skills.js';
import { inferDuration, inferExperienceText } from '../utils/jobParse.js';
import { cleanListingUrl, listingUrlProblem } from '../utils/listingUrl.js';
import { logger } from '../utils/logger.js';

/** Phrases that describe the role itself as an internship (not just mentioning internships). */
export const DESCRIBED_AS_INTERNSHIP =
  /\b(this|our)\s+(paid\s+|unpaid\s+|remote\s+|summer\s+|winter\s+|\d+[- ]month\s+|full[- ]time\s+|part[- ]time\s+)*(internship|intern position|intern role|co-?op position)\b(?!s)|\binternship (program(me)?|opportunity|position|role)\b|\bduration of (the )?internship\b/i;

export function fingerprintOf(company: string, title: string): string {
  const t = normalizeForKey(title)
    .replace(/\b(remote|hybrid|onsite|on site|summer|winter|spring|fall|20\d\d|m w d|f m d)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${normalizeForKey(company)}|${t}`;
}

/** Turns an adapter result into the fields we store for a Job. */
export function normaliseRaw(raw: RawJob, sourceKey: string, sourceName: string) {
  const applyUrl = cleanListingUrl(raw.applyUrl);
  const description = (raw.description ?? '').slice(0, 20000);
  const skills = extractSkills(`${raw.title}\n${(raw.tags ?? []).join(', ')}\n${description}`);
  return {
    fingerprint: fingerprintOf(raw.company, raw.title),
    canonicalUrl: canonicalizeUrl(applyUrl),
    title: raw.title.slice(0, 300),
    company: raw.company.slice(0, 200),
    companyLogo: raw.companyLogo && isHttpUrl(raw.companyLogo) ? raw.companyLogo : undefined,
    companyUrl: raw.companyUrl && isHttpUrl(raw.companyUrl) ? raw.companyUrl : undefined,
    description,
    summary: summarize(description),
    location: raw.location ?? '',
    countries: raw.countries ?? [],
    workMode: raw.workMode ?? 'unknown',
    remoteScope: raw.remoteScope ?? 'unknown',
    remoteRegions: raw.remoteRegions ?? [],
    // Some employers do not put "intern" in the title; the description often says so.
    ...(() => {
      const describedAsIntern = !raw.isInternship && raw.experienceLevel !== 'senior' && DESCRIBED_AS_INTERNSHIP.test(description.slice(0, 4000));
      const isInternship = Boolean(raw.isInternship) || describedAsIntern;
      return {
        employmentType: describedAsIntern ? 'internship' : raw.employmentType ?? 'unknown',
        isInternship,
        experienceLevel: describedAsIntern ? 'internship' : raw.experienceLevel ?? 'unknown',
      };
    })(),
    experienceText: inferExperienceText(description),
    duration: raw.duration || inferDuration(description),
    stipend: raw.stipend ?? { period: 'unknown', disclosed: false, unpaid: false },
    skills,
    tags: (raw.tags ?? []).slice(0, 30),
    postedAt: raw.postedAt,
    deadline: raw.deadline,
    applyUrl,
    sourceRef: {
      source: sourceKey,
      sourceName: raw.via ? `${sourceName} · via ${raw.via}` : sourceName,
      // Only http(s) links are stored (never javascript: or data: URLs from a provider).
      url: raw.sourceUrl && isHttpUrl(raw.sourceUrl) ? cleanListingUrl(raw.sourceUrl) : applyUrl,
      externalId: raw.externalId,
    },
  };
}

type Normalised = ReturnType<typeof normaliseRaw>;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Finds an existing job that is the same posting (same URL, same source id, or same company+title with similar text). */
export async function findDuplicate(n: Normalised): Promise<JobDoc | null> {
  // $elemMatch: source and id must match in the same entry of `sources`, not in two different ones.
  const byId = await Job.findOne({ sources: { $elemMatch: { source: n.sourceRef.source, externalId: n.sourceRef.externalId } } });
  if (byId) return byId;
  const byUrl = await Job.findOne({ canonicalUrl: n.canonicalUrl });
  if (byUrl) return byUrl;
  const candidates = await Job.find({ fingerprint: n.fingerprint }).limit(10);
  for (const c of candidates) {
    const sim = c.description && n.description ? jaccard(c.description, n.description) : 1;
    // Two different links on the same site are two postings (e.g. /jobs/1 and /jobs/3), unless the text matches.
    if (c.canonicalUrl && hostOf(c.canonicalUrl) === hostOf(n.canonicalUrl)) {
      if (sim >= 0.45) return c;
      continue;
    }
    // Same company + title found through different sites: the same posting, unless descriptions clearly
    // differ (e.g. two different internships with identical generic titles in different cities).
    const sameLocation = !c.location || !n.location || normalizeForKey(c.location) === normalizeForKey(n.location);
    if (sameLocation || sim >= 0.45) return c;
  }
  return null;
}

export interface UpsertResult {
  job: JobDoc;
  created: boolean;
}

/**
 * Upserts that could refer to the same job (same link, same company+title, same
 * source id) run one after another in this instance. Sources are searched in
 * parallel, so without this two of them finding the same posting at once could
 * both miss each other's insert and create two copies.
 */
const pending = new Map<string, Promise<unknown>>();
function oneAtATime<T>(keys: string[], fn: () => Promise<T>): Promise<T> {
  const before = keys.map((k) => pending.get(k)).filter(Boolean) as Promise<unknown>[];
  const run = Promise.allSettled(before).then(fn);
  const done = run.then(
    () => undefined,
    () => undefined,
  );
  for (const k of keys) pending.set(k, done);
  void done.then(() => {
    for (const k of keys) if (pending.get(k) === done) pending.delete(k);
  });
  return run;
}

/** Inserts or merges a listing, keeping every known source reference. */
export async function upsertJob(raw: RawJob, sourceKey: string, sourceName: string): Promise<UpsertResult | null> {
  if (!raw.title?.trim() || !raw.company?.trim()) return null;
  const problem = listingUrlProblem(raw.applyUrl);
  if (problem) {
    logger.info(`Skipping a ${sourceKey} listing: ${problem}`);
    return null;
  }
  const n = normaliseRaw(raw, sourceKey, sourceName);
  return oneAtATime([`url:${n.canonicalUrl}`, `fp:${n.fingerprint}`, `id:${sourceKey}|${raw.externalId}`], () => upsertNormalised(n, sourceKey));
}

async function upsertNormalised(n: ReturnType<typeof normaliseRaw>, sourceKey: string): Promise<UpsertResult> {
  const existing = await findDuplicate(n);
  const now = new Date();
  if (!existing) {
    const { sourceRef, ...fields } = n;
    const job = await Job.create({
      ...fields,
      primarySource: sourceKey,
      sources: [{ ...sourceRef, firstSeenAt: now, lastSeenAt: now }],
      lastSeenAt: now,
    });
    return { job, created: true };
  }

  const sameListing = existing.sources.find((s) => s.source === n.sourceRef.source && s.externalId === n.sourceRef.externalId);
  const ref = sameListing ?? existing.sources.find((s) => s.source === n.sourceRef.source);
  if (ref) ref.lastSeenAt = now;
  else existing.sources.push({ ...n.sourceRef, firstSeenAt: now, lastSeenAt: now });

  // A source re-delivering its own listing is authoritative for it: when only that source knows
  // the job, take its current title and company, so a corrected parser fixes listings stored earlier.
  if (sameListing && existing.sources.length === 1 && (existing.title !== n.title || existing.company !== n.company)) {
    existing.title = n.title;
    existing.company = n.company;
    existing.fingerprint = n.fingerprint;
  }

  // Fill gaps with richer data from the new source, never overwrite with blanks.
  if (n.description.length > (existing.description?.length ?? 0) + 200) {
    existing.description = n.description;
    existing.summary = n.summary;
    existing.skills = [...new Set([...(existing.skills ?? []), ...n.skills])];
  }
  if (!existing.companyLogo && n.companyLogo) existing.companyLogo = n.companyLogo;
  if (!existing.stipend?.disclosed && n.stipend.disclosed) existing.set('stipend', n.stipend);
  if (!existing.postedAt && n.postedAt) existing.postedAt = n.postedAt;
  if (!existing.deadline && n.deadline) existing.deadline = n.deadline;
  if (!existing.duration && n.duration) existing.duration = n.duration;
  if (existing.workMode === 'unknown' && n.workMode !== 'unknown') existing.workMode = n.workMode;
  if (!existing.countries?.length && n.countries.length) existing.countries = n.countries;
  if (!existing.isInternship && n.isInternship) {
    existing.isInternship = true;
    existing.employmentType = 'internship';
    existing.experienceLevel = 'internship';
  }
  existing.lastSeenAt = now;
  await existing.save();
  return { job: existing, created: false };
}

export function companySearchRegex(s: string): RegExp {
  return new RegExp(escapeRegex(s.trim()), 'i');
}
