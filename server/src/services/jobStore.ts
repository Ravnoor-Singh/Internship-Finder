import pLimit from 'p-limit';
import { Types } from 'mongoose';
import { Job, JobIdentity, type JobDoc } from '../models/index.js';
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

/**
 * A manual import is private to the user who typed it: only jobs that a
 * provider (not just the manual-import form) delivered are shared.
 */
export const SHARED_JOB = { $or: [{ manualImport: { $ne: true } }, { sources: { $elemMatch: { source: { $ne: 'manual' } } } }] };

export function isPrivateImport(job: { manualImport?: boolean | null; sources?: { source: string }[] | null }): boolean {
  return Boolean(job.manualImport) && (job.sources ?? []).every((s) => s.source === 'manual');
}

/** Finds an existing shared job that is the same posting (same URL, same source id, or same company+title with similar text). */
export async function findDuplicate(n: Normalised): Promise<JobDoc | null> {
  // $elemMatch: source and id must match in the same entry of `sources`, not in two different ones.
  const byId = await Job.findOne({ sources: { $elemMatch: { source: n.sourceRef.source, externalId: n.sourceRef.externalId } }, ...SHARED_JOB });
  if (byId) return byId;
  const byUrl = await Job.findOne({ canonicalUrl: n.canonicalUrl, ...SHARED_JOB });
  if (byUrl) return byUrl;
  const candidates = await Job.find({ fingerprint: n.fingerprint, ...SHARED_JOB }).limit(10);
  for (const c of candidates) if (sameCompanyTitleIsSamePosting(c, n)) return c;
  return null;
}

/** Descriptions long enough for their overlap to mean something (generic one-liners prove nothing). */
const MIN_COMPARABLE_TEXT = 200;
const KNOWN_MODES = new Set(['remote', 'hybrid', 'onsite']);

/** Two locations: both known and the same, both known and different, or at least one unknown. */
export function compareLocations(a: string | undefined | null, b: string | undefined | null): 'same' | 'different' | 'unknown' {
  const x = normalizeForKey(a ?? '');
  const y = normalizeForKey(b ?? '');
  if (!x || !y) return 'unknown';
  return x === y ? 'same' : 'different';
}

/**
 * Same company and title is not enough to call two listings the same posting.
 * The decision, with the reasons in order:
 *  - two different links on the same site are two postings, unless the texts match closely
 *  - different known work modes (remote vs on-site) or durations: different postings
 *  - different known locations: different postings
 *  - same known location: the same posting, unless both long descriptions clearly differ
 *  - location unknown on either side: only when both long descriptions match closely
 *    (a missing location never counts as a match)
 */
export function sameCompanyTitleIsSamePosting(
  c: { canonicalUrl?: string | null; description?: string | null; location?: string | null; workMode?: string | null; duration?: string | null },
  n: { canonicalUrl: string; description: string; location: string; workMode: string; duration: string },
): boolean {
  const comparable = (c.description?.length ?? 0) >= MIN_COMPARABLE_TEXT && n.description.length >= MIN_COMPARABLE_TEXT;
  const sim = comparable ? jaccard(c.description!, n.description) : 0;
  const closeText = comparable && sim >= 0.6;
  if (c.canonicalUrl && hostOf(c.canonicalUrl) === hostOf(n.canonicalUrl)) return closeText;
  if (c.workMode && KNOWN_MODES.has(c.workMode) && KNOWN_MODES.has(n.workMode) && c.workMode !== n.workMode) return false;
  if (c.duration && n.duration && normalizeForKey(c.duration) !== normalizeForKey(n.duration)) return false;
  const loc = compareLocations(c.location, n.location);
  if (loc === 'different') return false;
  if (loc === 'same') return !(comparable && sim < 0.2);
  return closeText;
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

/**
 * The same as upsertJob without this instance's queue: what a *different*
 * serverless instance does. Only the database (JobIdentity) coordinates these.
 * Exported for tests that simulate several instances in one process.
 */
export async function upsertJobAsSeparateInstance(raw: RawJob, sourceKey: string, sourceName: string): Promise<UpsertResult | null> {
  if (!raw.title?.trim() || !raw.company?.trim() || listingUrlProblem(raw.applyUrl)) return null;
  return upsertNormalised(normaliseRaw(raw, sourceKey, sourceName), sourceKey);
}

/** The posting's reliable identity keys (see JobIdentity). */
export function identityKeys(n: { sourceRef: { source: string; externalId?: string }; canonicalUrl?: string }): string[] {
  const keys: string[] = [];
  if (n.sourceRef.externalId) keys.push(`src:${n.sourceRef.source}|${n.sourceRef.externalId}`.slice(0, 900));
  if (n.canonicalUrl) keys.push(`url:${n.canonicalUrl}`.slice(0, 900));
  return keys;
}

/** A pending claim older than this was left by an instance that crashed before storing its job. */
const STALE_CLAIM_MS = 60_000;
const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The job these identity keys already belong to. Repairs what a crashed
 * instance may have left: a claim whose job was stored but never marked bound
 * is bound; a stale claim without a job is cleared; a bound key whose job is
 * gone is cleared. `busy` means another instance is storing the job right now.
 */
async function jobForKeys(keys: string[]): Promise<{ job?: JobDoc; busy: boolean }> {
  if (!keys.length) return { busy: false };
  const claims = await JobIdentity.find({ key: { $in: keys } }).lean();
  claims.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  let busy = false;
  for (const claim of claims) {
    const job = await Job.findById(claim.job);
    if (job && isPrivateImport(job)) {
      // Older versions shared manual imports through identity keys. Such a job stays with its
      // importer; the key is released so a provider's listing becomes its own shared job.
      await JobIdentity.deleteOne({ _id: claim._id, job: claim.job });
      continue;
    }
    if (job) {
      if (claim.state === 'pending') await JobIdentity.updateOne({ _id: claim._id, job: claim.job }, { $set: { state: 'bound' } });
      return { job, busy: false };
    }
    const stale = claim.state === 'bound' || Date.now() - new Date(claim.claimedAt ?? 0).getTime() > STALE_CLAIM_MS;
    if (stale) await JobIdentity.deleteOne({ _id: claim._id, job: claim.job, state: claim.state });
    else busy = true;
  }
  return { busy };
}

/** Records that these keys belong to `jobId` (keys already owned by another job are left alone and logged). */
async function bindKeys(keys: string[], jobId: Types.ObjectId) {
  for (const key of keys) {
    try {
      await JobIdentity.updateOne({ key }, { $setOnInsert: { key, job: jobId, state: 'bound', claimedAt: new Date() } }, { upsert: true });
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
  }
}

/**
 * Inserts or merges one normalised listing. Strong identity first (the same
 * provider id or the same link, enforced by JobIdentity's unique keys), then
 * company+title evidence; a new job is only created after claiming its keys,
 * so instances racing on the same posting end up with one job.
 */
async function upsertNormalised(n: ReturnType<typeof normaliseRaw>, sourceKey: string): Promise<UpsertResult> {
  const keys = identityKeys(n);
  for (let attempt = 0; attempt < 10; attempt++) {
    const known = await jobForKeys(keys);
    if (known.job) return mergeInto(known.job, n);
    if (known.busy) {
      await pause(50 * (attempt + 1)); // another instance is storing this posting: use its job
      continue;
    }
    // Jobs stored before identities existed, or the same posting found through another site.
    const existing = await findDuplicate(n);
    if (existing) {
      await bindKeys(keys, existing._id);
      return mergeInto(existing, n);
    }
    // New posting: claim every key first. The unique index lets only one instance win each key.
    const jobId = new Types.ObjectId();
    const claimed: string[] = [];
    let lost = false;
    for (const key of keys) {
      try {
        await JobIdentity.create({ key, job: jobId, state: 'pending', claimedAt: new Date() });
        claimed.push(key);
      } catch (err) {
        if (!isDuplicateKey(err)) {
          await JobIdentity.deleteMany({ key: { $in: claimed }, job: jobId });
          throw err;
        }
        lost = true;
        break;
      }
    }
    if (lost) {
      // Someone else claimed this posting first: give back what we claimed and use theirs.
      await JobIdentity.deleteMany({ key: { $in: claimed }, job: jobId });
      continue;
    }
    const now = new Date();
    const { sourceRef, ...fields } = n;
    let job: JobDoc;
    try {
      job = await Job.create({
        _id: jobId,
        ...fields,
        primarySource: sourceKey,
        sources: [{ ...sourceRef, firstSeenAt: now, lastSeenAt: now }],
        lastSeenAt: now,
      });
    } catch (err) {
      await JobIdentity.deleteMany({ job: jobId, state: 'pending' }); // nothing half-claimed stays behind
      throw err;
    }
    await JobIdentity.updateMany({ job: jobId, state: 'pending' }, { $set: { state: 'bound' } });
    return { job, created: true };
  }
  throw new Error('Could not store the listing: another instance kept it busy');
}

/** Bulk stores run one after another in this instance, so two sources cannot both miss each other's new job. */
const bulkQueue = pLimit(1);

/**
 * Stores many listings of one source with a handful of database round trips
 * (instead of several per listing) and returns the ids of their jobs. The rules
 * are those of upsertJob: identity keys, then id, link and company+title
 * evidence. Listings another instance is storing at the same moment go through
 * upsertJob, which waits for it.
 */
export function upsertJobs(raws: RawJob[], sourceKey: string, sourceName: string): Promise<string[]> {
  return bulkQueue(() => storeBatch(raws, sourceKey, sourceName));
}

async function storeBatch(raws: RawJob[], sourceKey: string, sourceName: string): Promise<string[]> {
  const usable = raws.filter((r) => r.title?.trim() && r.company?.trim() && !listingUrlProblem(r.applyUrl));
  if (usable.length < raws.length) logger.info(`Skipped ${raws.length - usable.length} ${sourceKey} listings without a title, company or usable link`);
  const items = usable.map((raw) => ({ raw, n: normaliseRaw(raw, sourceKey, sourceName) }));
  if (!items.length) return [];

  const claims = await JobIdentity.find({ key: { $in: items.flatMap((i) => identityKeys(i.n)) } }).lean();
  const claimed = new Map(claims.map((c) => [c.key, String(c.job)]));
  const [owned, similar] = await Promise.all([
    Job.find({ _id: { $in: claims.map((c) => c.job) } }),
    Job.find({
      $and: [
        SHARED_JOB,
        {
          $or: [
            { canonicalUrl: { $in: items.map((i) => i.n.canonicalUrl) } },
            { fingerprint: { $in: items.map((i) => i.n.fingerprint) } },
            { sources: { $elemMatch: { source: sourceKey, externalId: { $in: items.map((i) => i.n.sourceRef.externalId) } } } },
          ],
        },
      ],
    }),
  ]);

  const byId = new Map<string, JobDoc>();
  const byListing = new Map<string, JobDoc>();
  const byUrl = new Map<string, JobDoc>();
  const byFingerprint = new Map<string, JobDoc[]>();
  const index = (job: JobDoc) => {
    byId.set(String(job._id), job);
    for (const s of job.sources) if (s.source === sourceKey && s.externalId) byListing.set(s.externalId, job);
    if (job.canonicalUrl && !byUrl.has(job.canonicalUrl)) byUrl.set(job.canonicalUrl, job);
    byFingerprint.set(job.fingerprint, [...(byFingerprint.get(job.fingerprint) ?? []), job]);
  };
  for (const job of [...owned, ...similar]) if (!byId.has(String(job._id)) && !isPrivateImport(job)) index(job);

  const ids = new Set<string>();
  const oneByOne: RawJob[] = [];
  const keysOf = new Map<string, { job: JobDoc; raw: RawJob }>();
  const stored: { job: JobDoc; raw: RawJob }[] = [];
  const now = new Date();
  for (const { raw, n } of items) {
    const keys = identityKeys(n);
    const owner = keys.map((k) => claimed.get(k)).find(Boolean);
    if (owner && !byId.has(owner)) {
      oneByOne.push(raw); // claimed by an instance that has not stored it yet, a crashed one, or a private import
      continue;
    }
    let job =
      (owner && byId.get(owner)) ||
      byListing.get(n.sourceRef.externalId) ||
      byUrl.get(n.canonicalUrl) ||
      byFingerprint.get(n.fingerprint)?.find((c) => sameCompanyTitleIsSamePosting(c, n));
    if (job) applyListing(job, n);
    else {
      const { sourceRef, ...fields } = n;
      job = new Job({ ...fields, primarySource: sourceKey, sources: [{ ...sourceRef, firstSeenAt: now, lastSeenAt: now }], lastSeenAt: now });
      index(job);
    }
    for (const k of keys) if (!claimed.has(k)) keysOf.set(k, { job, raw });
    stored.push({ job, raw });
    ids.add(String(job._id));
  }

  // Claim the new keys first; the unique index lets only one instance win each. Jobs that lose go one by one.
  const lost = new Set<string>();
  if (keysOf.size) {
    try {
      await JobIdentity.insertMany([...keysOf].map(([key, { job }]) => ({ key, job: job._id, state: 'pending', claimedAt: now })), { ordered: false });
    } catch (err) {
      const failed = (err as { writeErrors?: { index: number }[] }).writeErrors;
      if (!isDuplicateKey(err) || !failed) throw err;
      const entries = [...keysOf.values()];
      for (const f of failed) {
        const { job, raw } = entries[f.index];
        if (!job.isNew || lost.has(String(job._id))) continue;
        lost.add(String(job._id));
        ids.delete(String(job._id));
        oneByOne.push(raw);
      }
      if (lost.size) await JobIdentity.deleteMany({ job: { $in: [...lost] }, state: 'pending' });
    }
  }
  const changed = [...byId.values()].filter((j) => ids.has(String(j._id)) && !lost.has(String(j._id)) && (j.isNew || j.isModified()));
  try {
    const fresh = changed.filter((j) => j.isNew);
    if (fresh.length) await Job.insertMany(fresh, { ordered: false });
    const known = changed.filter((j) => !fresh.includes(j));
    if (known.length) {
      await Job.bulkSave(known).catch(async () => {
        // Another instance changed one of them meanwhile: merge each on its own, which retries.
        for (const { job, raw } of stored) if (known.includes(job)) oneByOne.push(raw);
      });
    }
  } catch (err) {
    await JobIdentity.deleteMany({ job: { $in: changed.map((j) => j._id) }, state: 'pending' });
    throw err;
  }
  if (keysOf.size) await JobIdentity.updateMany({ job: { $in: [...ids] }, state: 'pending' }, { $set: { state: 'bound' } });

  const limit = pLimit(8);
  await Promise.all(
    oneByOne.map((raw) =>
      limit(async () => {
        try {
          const r = await upsertJob(raw, sourceKey, sourceName);
          if (r) ids.add(String(r.job._id));
        } catch (err) {
          logger.warn(`Skipping a ${sourceKey} listing: ${(err as Error).message}`);
        }
      }),
    ),
  );
  return [...ids];
}

/** Adds the listing's source to a job and fills gaps; retried if another instance saved the job meanwhile. */
async function mergeInto(found: JobDoc, n: ReturnType<typeof normaliseRaw>): Promise<UpsertResult> {
  let existing: JobDoc | null = found;
  for (let attempt = 0; existing && attempt < 3; attempt++) {
    try {
      applyListing(existing, n);
      await existing.save();
      return { job: existing, created: false };
    } catch (err) {
      if ((err as Error)?.name !== 'VersionError') throw err;
      existing = await Job.findById(found._id);
    }
  }
  throw new Error('Could not update the job: it kept changing');
}

function applyListing(existing: JobDoc, n: ReturnType<typeof normaliseRaw>) {
  const now = new Date();
  const sameListing = existing.sources.find((s) => s.source === n.sourceRef.source && s.externalId === n.sourceRef.externalId);
  const ref = sameListing ?? existing.sources.find((s) => s.source === n.sourceRef.source);
  if (ref) ref.lastSeenAt = now;
  else {
    existing.sources.push({ ...n.sourceRef, firstSeenAt: now, lastSeenAt: now });
    // A push alone does not check the version: without this, two instances could add the same source twice.
    if (!existing.isNew) existing.increment();
  }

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
}

/**
 * Stores a job a user entered through the manual-import form. It is private to
 * that user: it never merges into the shared catalogue (where other users would
 * see the typed title, description or stipend), and providers' listings never
 * merge into it. Importing the same link again updates the user's own copy.
 */
export async function savePrivateImport(raw: RawJob, userId: Types.ObjectId): Promise<UpsertResult | null> {
  if (!raw.title?.trim() || !raw.company?.trim()) return null;
  const problem = listingUrlProblem(raw.applyUrl);
  if (problem) throw Object.assign(new Error(problem), { statusCode: 400 });
  const n = normaliseRaw(raw, 'manual', 'Manual import');
  const { sourceRef, ...fields } = n;
  const now = new Date();
  const existing = await Job.findOne({ importedBy: userId, manualImport: true, canonicalUrl: n.canonicalUrl, 'sources.source': 'manual' });
  if (existing && isPrivateImport(existing)) {
    existing.set({ ...fields, lastSeenAt: now });
    existing.set('sources', [{ ...sourceRef, firstSeenAt: existing.sources[0]?.firstSeenAt ?? now, lastSeenAt: now }]);
    await existing.save();
    return { job: existing, created: false };
  }
  const job = await Job.create({
    ...fields,
    primarySource: 'manual',
    sources: [{ ...sourceRef, firstSeenAt: now, lastSeenAt: now }],
    manualImport: true,
    importedBy: userId,
    lastSeenAt: now,
  });
  return { job, created: true };
}

/**
 * Account deletion: removes the user's private imports (text they typed) that
 * nobody else uses; any other job they imported simply forgets who imported it.
 */
export async function removeImportsOf(userId: Types.ObjectId, isUsedByOthers: (jobId: Types.ObjectId) => Promise<boolean>) {
  const jobs = await Job.find({ importedBy: userId }).select('_id manualImport sources').lean();
  for (const j of jobs) {
    if (isPrivateImport(j) && !(await isUsedByOthers(j._id))) {
      await Job.deleteOne({ _id: j._id });
      await JobIdentity.deleteMany({ job: j._id });
    } else {
      await Job.updateOne({ _id: j._id }, { $unset: { importedBy: 1 } });
    }
  }
}

export function companySearchRegex(s: string): RegExp {
  return new RegExp(escapeRegex(s.trim()), 'i');
}
