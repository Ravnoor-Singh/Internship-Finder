import pLimit from 'p-limit';
import type { Types } from 'mongoose';
import { ADAPTERS, activeSourceKeys, getAdapter } from '../integrations/sources/index.js';
import type { SearchQuery, SourceAdapter, SourceContext } from '../integrations/sources/types.js';
import { Job, JobMatch, JobSource, SearchHistory } from '../models/index.js';
import { http } from '../utils/http.js';
import { logger } from '../utils/logger.js';
import { runInBackground } from '../utils/background.js';
import { SHARED_JOB, upsertJobs } from './jobStore.js';
import { escapeRegex } from '../utils/text.js';
import { matchJob, type MatchPreferences, type MatchProfile } from './matchingService.js';
import { buildSearchQuery } from './queryBuilder.js';
import { loadMatchContext } from './userContext.js';
import { loadRates } from './fxService.js';
import { notify } from './notificationService.js';
import { badRequest, conflict } from '../utils/errors.js';
import { UNAVAILABLE_AFTER, missingCredentials, observeAnswer, openListings, rateLimitPause, recordFailure, recordSuccess, sourceStatus, sourceTimeoutMs, withTimeout } from './sourceHealth.js';

const running = new Set<string>(); // userIds with a search in progress in this instance

/**
 * A search runs inside one serverless function (limit 300 s). One still marked
 * "running" after this long was cut off (time limit, crash, redeploy) and will
 * never finish on its own.
 */
export const SEARCH_STALE_MS = 6 * 60_000;
/** Sources not started by then are skipped, so the search can finish and score within the function limit. */
export const SEARCH_DEADLINE_MS = 200_000;
const INTERRUPTED = 'This search was interrupted before it finished (the server stopped it). Listings saved before that are kept; please run the search again.';

/** Marks searches that were cut off as failed, so their pages stop waiting and they can be deleted. */
export async function expireStaleSearches(userId?: Types.ObjectId, now = new Date()) {
  const filter: Record<string, unknown> = { status: { $in: ['running', 'queued'] }, startedAt: { $lt: new Date(now.getTime() - SEARCH_STALE_MS) } };
  if (userId) filter.user = userId;
  await SearchHistory.updateMany(
    filter,
    {
      $set: {
        status: 'failed',
        error: INTERRUPTED,
        finishedAt: now,
        'sources.$[s].status': 'error',
        'sources.$[s].error': 'Not finished: the search was interrupted.',
      },
    },
    { arrayFilters: [{ 's.status': { $in: ['pending', 'running'] } }] },
  );
}

/** True while the user has a search in progress in any instance (stale ones are expired first). */
export async function hasRunningSearch(userId: Types.ObjectId): Promise<boolean> {
  if (running.has(String(userId))) return true;
  await expireStaleSearches(userId);
  return Boolean(await SearchHistory.exists({ user: userId, status: { $in: ['running', 'queued'] } }));
}

export interface StartSearchOptions {
  sources?: string[];
  roles?: string[];
  trigger?: 'manual' | 'scheduled';
}

/** Which adapters a search will use, given the user's selection. */
export function selectAdapters(selected: string[] | undefined): SourceAdapter[] {
  const keys = selected?.length ? new Set(selected) : null;
  return ADAPTERS.filter((a) => !keys || keys.has(a.key));
}


/**
 * Creates a SearchHistory record and runs the search in the background so the
 * HTTP request returns immediately. Progress is written to the record and
 * polled by the client.
 */
export async function startSearch(userId: Types.ObjectId, opts: StartSearchOptions = {}, ctx: SourceContext = { http }) {
  const id = String(userId);
  // Checked in the database too: another serverless instance may be running this user's search.
  if (await hasRunningSearch(userId)) throw conflict('A search is already running. Please wait for it to finish.');
  const { profile, prefs, raw } = await loadMatchContext(userId);
  const roles = opts.roles?.length ? opts.roles : prefs.roles;
  if (!roles.length && !profile.skills.length) {
    throw badRequest('Add at least one preferred role or upload your CV before searching.');
  }
  // Saved selections may still name removed sources; ignore those, and search everything if none are left.
  const chosen = activeSourceKeys(opts.sources?.length ? opts.sources : raw.sources);
  const selectedKeys = chosen.length ? chosen : undefined;
  const adapters = selectAdapters(selectedKeys);
  if (!adapters.length) throw badRequest('No valid sources selected.');

  const query = buildSearchQuery({
    roles,
    skills: profile.skills,
    countries: prefs.locations.map((l) => l.country).filter((c) => c !== 'Other European countries'),
    cities: prefs.locations.map((l) => l.city ?? ''),
    workModes: prefs.workModes,
    remoteWorldwide: prefs.remoteWorldwide,
    internshipTypes: prefs.internshipTypes,
    experienceLevels: prefs.experienceLevels,
    datePostedWithinDays: prefs.datePostedWithinDays,
  });

  const history = await SearchHistory.create({
    user: userId,
    trigger: opts.trigger ?? 'manual',
    status: 'running',
    roles,
    queries: [...query.variants, ...query.queries.filter((x) => !query.variants.includes(x))].slice(0, 20),
    startedAt: new Date(),
    sources: adapters.map((a) => ({
      key: a.key,
      name: a.name,
      mode: a.mode,
      status: a.mode === 'external' ? 'external' : missingCredentials(a).length ? 'skipped' : 'pending',
      error: missingCredentials(a).length
        ? `Not set up on this server yet${a.externalLinks ? '; search links were added instead' : ''}.`
        : undefined,
      // Live sources that also have search links keep them as a fallback.
      externalLinks: a.externalLinks?.(query) ?? [],
    })),
  });

  running.add(id);
  // Fire and forget; errors are recorded on the history document.
  // Runs after the response; on Vercel, waitUntil keeps the function alive until it finishes.
  const work = runSearch(history._id, userId, adapters, query, { ...prefs, roles }, profile, ctx)
    .catch(async (err) => {
      logger.error('Search failed', err);
      await SearchHistory.updateOne({ _id: history._id }, { status: 'failed', error: (err as Error).message, finishedAt: new Date() });
      await notify(userId, { type: 'search_failed', title: 'Search failed', body: 'Your internship search could not finish. Please try again.', link: `/search/${history._id}` });
    })
    .finally(() => running.delete(id));
  runInBackground(work, 'Search');

  return history;
}

/** Listings stored and shown at a time: a big source's best listings appear before its last ones are stored. */
const PUBLISH_CHUNK = 300;
/** Job boards in their own small pool, so slow page reading never holds up the APIs and feeds. */
const FAST_SOURCES_AT_ONCE = 6;
const SCRAPED_SOURCES_AT_ONCE = 2;
/** After repeated failures a source is left out of searches for this long, then tried again. */
const CIRCUIT_PAUSE_MS = 15 * 60_000;
/** A listing no source has delivered for this long is not offered as a recent result. */
const RECENT_MS = 7 * 86400e3;

/**
 * Listings already stored from earlier searches (anyone's; listings are public)
 * that fit this one, newest first. Shown at once while the sources are asked.
 */
export async function recentJobIds(query: SearchQuery, sourceKeys: string[], now = new Date()): Promise<string[]> {
  if (!query.titleTerms.length) return [];
  const and: Record<string, unknown>[] = [SHARED_JOB, { $or: [{ deadline: null }, { deadline: { $gt: now } }] }];
  if (query.postedWithinDays) and.push({ $or: [{ postedAt: null }, { postedAt: { $gte: new Date(now.getTime() - query.postedWithinDays * 86400e3) } }] });
  if (query.countries.length) and.push({ $or: [{ countries: { $in: query.countries } }, { remoteScope: 'worldwide' }, { workMode: 'remote', countries: { $size: 0 } }] });
  const jobs = await Job.find({
    ...(query.internshipFocus ? { isInternship: true } : {}),
    lastSeenAt: { $gte: new Date(now.getTime() - RECENT_MS) },
    'verification.status': { $ne: 'expired' },
    'sources.source': { $in: sourceKeys },
    title: new RegExp(query.titleTerms.map(escapeRegex).join('|'), 'i'),
    $and: and,
  })
    .sort({ postedAt: -1 })
    .limit(PUBLISH_CHUNK)
    .select('_id')
    .lean();
  return jobs.map((j) => String(j._id));
}

async function runSearch(
  historyId: Types.ObjectId,
  userId: Types.ObjectId,
  adapters: SourceAdapter[],
  query: SearchQuery,
  prefs: MatchPreferences,
  profile: MatchProfile,
  ctx: SourceContext,
) {
  const startedAt = new Date();
  // Usually instant (cached). A slow rates provider only means the first batch compares fewer currencies.
  await Promise.race([loadRates(ctx.http), new Promise((r) => setTimeout(r, 1500))]);
  const elapsed = () => Date.now() - startedAt.getTime();
  const runnable = adapters.filter((a) => a.mode !== 'external' && !missingCredentials(a).length && a.search);
  const found = { all: new Set<string>(), relevant: new Set<string>(), fresh: new Set<string>() };
  let fetched = 0;
  let cached = 0;
  const timings: Record<string, number> = {};

  /** Scores listings for the user and makes them visible, with the totals so far. One batch at a time. */
  const oneAtATime = pLimit(1);
  const publish = (getIds: () => Promise<string[]>) =>
    oneAtATime(async () => {
      const ids = await getIds();
      const scored = await scoreJobsForUser(userId, ids, profile, prefs, historyId);
      ids.forEach((id) => found.all.add(id));
      scored.relevant.forEach((id) => found.relevant.add(id));
      scored.newMatches.forEach((id) => found.fresh.add(id));
      await SearchHistory.updateOne({ _id: historyId }, { $set: { totals: totals() } });
      return ids.length;
    });
  const totals = () => ({ fetched, cached, unique: found.all.size, relevant: found.relevant.size, newMatches: found.fresh.size });

  // Recent listings first: useful results within the first moments, before any website answers.
  const recent = publish(async () => {
    const ids = await recentJobIds(query, runnable.map((a) => a.key));
    cached = ids.length;
    return ids;
  })
    .then(() => (timings.cachedMs = elapsed()))
    .catch((err) => logger.warn(`Recent listings could not be shown: ${(err as Error).message}`));

  const setSource = (key: string, fields: Record<string, unknown>) =>
    SearchHistory.updateOne({ _id: historyId, 'sources.key': key }, { $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`sources.$.${k}`, v])) });

  const health = new Map((await JobSource.find({ key: { $in: runnable.map((a) => a.key) } }).lean()).map((h) => [h.key, h]));
  const deadline = startedAt.getTime() + SEARCH_DEADLINE_MS;

  const runSource = async (adapter: SourceAdapter) => {
    const started = Date.now();
    const remaining = deadline - started;
    if (remaining < 5_000) {
      // Out of time: finish with what the other sources found instead of being cut off mid-way.
      await setSource(adapter.key, { status: 'error', error: 'Not searched: the search ran out of time. Try again with fewer sources.' });
      return;
    }
    const h = health.get(adapter.key);
    const paused = rateLimitPause(h);
    if (paused) {
      await setSource(adapter.key, { status: 'skipped', error: paused });
      return;
    }
    if (h && (h.consecutiveFailures ?? 0) >= UNAVAILABLE_AFTER && h.lastRunAt && started - h.lastRunAt.getTime() < CIRCUIT_PAUSE_MS) {
      await setSource(adapter.key, { status: 'skipped', error: `Paused for a few minutes after ${h.consecutiveFailures} failed attempts in a row (${h.lastError ?? 'unknown error'}).` });
      return;
    }
    await setSource(adapter.key, { status: 'running' });
    const answer = observeAnswer(ctx);
    try {
      const results = openListings(adapter, await withTimeout(adapter.search!(query, answer.ctx), Math.min(sourceTimeoutMs(adapter), remaining), `${adapter.name} timed out`));
      const answeredMs = Date.now() - started;
      fetched += results.length;
      // Internships first, newest first, so the first chunk holds the most useful listings.
      const ordered = [...results].sort((a, b) => Number(Boolean(b.isInternship)) - Number(Boolean(a.isInternship)) || (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0));
      let stored = 0;
      for (let i = 0; i < Math.max(1, ordered.length); i += PUBLISH_CHUNK) {
        const last = i + PUBLISH_CHUNK >= ordered.length;
        stored += await publish(() => upsertJobs(ordered.slice(i, i + PUBLISH_CHUNK), adapter.key, adapter.name));
        if (results.length) timings.firstFreshMs ??= elapsed();
        await setSource(adapter.key, { found: stored, ...(last ? { status: 'ok', durationMs: answeredMs } : {}) });
      }
      await recordSuccess(adapter, results.length, answeredMs, 'search', { ...answer.info(), internships: results.filter((j) => j.isInternship).length });
    } catch (err) {
      // One failed source never stops the whole search.
      const { message } = await recordFailure(adapter, err, Date.now() - started, 'search');
      // A source with search links falls back to them instead of an error.
      const fallback = Boolean(adapter.externalLinks);
      await setSource(adapter.key, {
        status: fallback ? 'skipped' : 'error',
        error: fallback ? `Live search unavailable (${message}). Search links were added instead.` : message,
        durationMs: Date.now() - started,
      });
    }
  };

  const fast = pLimit(FAST_SOURCES_AT_ONCE);
  const scraped = pLimit(SCRAPED_SOURCES_AT_ONCE);
  await Promise.all([recent, ...runnable.map((a) => (a.mode === 'scrape' ? scraped : fast)(() => runSource(a)))]);

  await SearchHistory.updateOne({ _id: historyId }, { status: 'completed', finishedAt: new Date(), totals: totals() });
  // The search is finished once it says so: allow the next one now, not after the notifications below.
  running.delete(String(userId));
  logger.info(JSON.stringify({ event: 'search_done', search: String(historyId), ...timings, totalMs: elapsed(), ...totals() }));

  const { raw } = await loadMatchContext(userId);
  const alertMin = raw.alerts?.minScore ?? 70;
  if (raw.alerts?.enabled !== false && found.fresh.size > 0) {
    const strong = await JobMatch.countDocuments({ user: userId, lastSearch: historyId, relevant: true, score: { $gte: alertMin }, firstSeenAt: { $gte: startedAt } });
    if (strong > 0) {
      await notify(userId, {
        type: 'new_matches',
        title: `${strong} new internship${strong === 1 ? '' : 's'} match you at ${alertMin}%+`,
        body: `Your latest search found ${found.fresh.size} new relevant opportunities.`,
        link: `/results?search=${historyId}`,
      });
    }
  }
  await notify(userId, {
    type: 'search_completed',
    title: 'Search finished',
    body: `Compared ${found.all.size} unique listings, ${found.relevant.size} relevant to you.`,
    link: `/search/${historyId}`,
  }, { emailEligible: false });
}

/** Scores jobs for one user and stores the private JobMatch records. Returns the relevant job ids, and the newly found ones among them. */
export async function scoreJobsForUser(
  userId: Types.ObjectId,
  jobIds: string[],
  profile: MatchProfile,
  prefs: MatchPreferences,
  searchId?: Types.ObjectId,
) {
  const relevant: string[] = [];
  const newMatches: string[] = [];
  const now = new Date();
  for (let i = 0; i < jobIds.length; i += 200) {
    const batch = await Job.find({ _id: { $in: jobIds.slice(i, i + 200) } }).lean();
    const existing = new Set(
      (await JobMatch.find({ user: userId, job: { $in: batch.map((b) => b._id) } }).select('job').lean()).map((m) => String(m.job)),
    );
    const ops = batch.map((job) => {
      const m = matchJob(job as never, profile, prefs);
      if (m.relevant) relevant.push(String(job._id));
      if (m.relevant && !existing.has(String(job._id))) newMatches.push(String(job._id));
      return {
        updateOne: {
          filter: { user: userId, job: job._id },
          update: {
            $set: {
              score: m.score,
              breakdown: { ...m.breakdown, eligibilityFactor: m.eligibilityFactor },
              reasons: m.reasons,
              issues: m.issues,
              matchingSkills: m.matchingSkills,
              missingSkills: m.missingSkills,
              matchedRoles: m.matchedRoles,
              relevant: m.relevant,
              hardFiltered: m.hardFiltered,
              stipendMonthly: m.stipendMonthly,
              postedAt: job.postedAt,
              company: job.company,
              lastSeenAt: now,
              ...(searchId ? { lastSearch: searchId } : {}),
            },
            $setOnInsert: { firstSeenAt: now, excluded: false },
          },
          upsert: true,
        },
      };
    });
    if (ops.length) await JobMatch.bulkWrite(ops as never, { ordered: false });
  }
  return { relevant, newMatches };
}

/** Re-scores every job the user has seen (after CV or preference changes). */
export async function rescoreAllForUser(userId: Types.ObjectId) {
  const { profile, prefs } = await loadMatchContext(userId);
  const ids = (await JobMatch.find({ user: userId }).select('job').lean()).map((m) => String(m.job));
  if (!ids.length) return { relevant: 0, total: 0 };
  const r = await scoreJobsForUser(userId, ids, profile, prefs);
  return { relevant: r.relevant.length, total: ids.length };
}

const METHOD: Record<SourceAdapter['mode'], string> = {
  api: 'Official API',
  feed: 'Public feed',
  scrape: 'Scrapling',
  external: 'External search / manual import',
};

export function sourceCatalog() {
  return ADAPTERS.map((a) => ({
    key: a.key,
    name: a.name,
    homepage: a.homepage,
    mode: a.mode,
    description: a.description,
    accessNotes: a.accessNotes,
    regions: a.regions,
    internshipFocused: Boolean(a.internshipFocused),
    requiresCredentials: a.requiresCredentials ?? [],
    missingCredentials: missingCredentials(a),
    configured: a.mode === 'external' || !missingCredentials(a).length,
    /** Can be queried from the server right now (implemented, keys present). */
    runnable: a.mode !== 'external' && !missingCredentials(a).length && Boolean(a.search),
    method: a.method ?? METHOD[a.mode],
    policyUrl: a.policy?.url,
  }));
}

export { getAdapter, sourceStatus };
