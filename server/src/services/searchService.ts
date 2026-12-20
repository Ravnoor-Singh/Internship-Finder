import pLimit from 'p-limit';
import type { Types } from 'mongoose';
import { ADAPTERS, activeSourceKeys, getAdapter } from '../integrations/sources/index.js';
import type { SearchCoverage, SearchQuery, SourceAdapter, SourceContext } from '../integrations/sources/types.js';
import { Job, JobMatch, SearchHistory } from '../models/index.js';
import { http } from '../utils/http.js';
import { logger } from '../utils/logger.js';
import { runInBackground } from '../utils/background.js';
import { upsertJob } from './jobStore.js';
import { matchJob, type MatchPreferences, type MatchProfile } from './matchingService.js';
import { buildSearchQuery } from './queryBuilder.js';
import { loadMatchContext } from './userContext.js';
import { loadRates } from './fxService.js';
import { notify } from './notificationService.js';
import { badRequest, conflict } from '../utils/errors.js';
import { SOURCE_TIMEOUT_MS, coverageMissingCredentials, missingCredentials, recordFailure, recordSuccess, sourceStatus, withTimeout } from './sourceHealth.js';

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
  // Choosing a platform such as LinkedIn also runs the aggregator that brings its listings in.
  if (keys) for (const a of ADAPTERS) if (keys.has(a.key)) for (const c of a.coveredBy ?? []) keys.add(c);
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
        ? `Not searched: needs ${missingCredentials(a).join(' and ')} in server/.env${a.externalLinks ? '. Search links were added instead.' : ''}`
        : undefined,
      // Live sources that also have search links (the SerpApi boards) keep them as a fallback.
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
  await loadRates(ctx.http);
  const limit = pLimit(4);
  const runnable = adapters.filter((a) => a.mode !== 'external' && !missingCredentials(a).length && a.search);
  const jobIds = new Set<string>();
  let fetched = 0;
  const deadline = startedAt.getTime() + SEARCH_DEADLINE_MS;

  await Promise.all(
    runnable.map((adapter) =>
      limit(async () => {
        const started = Date.now();
        const remaining = deadline - started;
        if (remaining < 5_000) {
          // Out of time: finish with what the other sources found instead of being cut off mid-way.
          await SearchHistory.updateOne(
            { _id: historyId, 'sources.key': adapter.key },
            { $set: { 'sources.$.status': 'error', 'sources.$.error': 'Not searched: the search ran out of time. Try again with fewer sources.' } },
          );
          return;
        }
        await SearchHistory.updateOne({ _id: historyId, 'sources.key': adapter.key }, { $set: { 'sources.$.status': 'running' } });
        let coverage: SearchCoverage | undefined;
        const sourceCtx: SourceContext = { ...ctx, report: (c) => (coverage = c) };
        try {
          const results = await withTimeout(adapter.search!(query, sourceCtx), Math.min(SOURCE_TIMEOUT_MS, remaining), `${adapter.name} timed out`);
          let stored = 0;
          for (const raw of results) {
            try {
              const r = await upsertJob(raw, adapter.key, adapter.name);
              if (r) {
                jobIds.add(String(r.job._id));
                stored++;
              }
            } catch (err) {
              logger.warn(`Skipping a ${adapter.key} listing: ${(err as Error).message}`);
            }
          }
          fetched += results.length;
          await SearchHistory.updateOne(
            { _id: historyId, 'sources.key': adapter.key },
            { $set: { 'sources.$.status': 'ok', 'sources.$.found': stored, 'sources.$.durationMs': Date.now() - started, ...(coverage ? { 'sources.$.coverage': coverage } : {}) } },
          );
          await recordSuccess(adapter, results.length, Date.now() - started, 'search');
        } catch (err) {
          // One failed source never stops the whole search.
          const { message } = await recordFailure(adapter, err, Date.now() - started, 'search');
          // A source with search links falls back to them (e.g. SerpApi quota used up) instead of an error.
          const fallback = Boolean(adapter.externalLinks);
          await SearchHistory.updateOne(
            { _id: historyId, 'sources.key': adapter.key },
            {
              $set: {
                'sources.$.status': fallback ? 'skipped' : 'error',
                'sources.$.error': fallback ? `Live search unavailable (${message}). Search links were added instead.` : message,
                'sources.$.durationMs': Date.now() - started,
                ...(coverage ? { 'sources.$.coverage': coverage } : {}),
              },
            },
          );
        }
      }),
    ),
  );

  const { relevant, newMatches } = await scoreJobsForUser(userId, [...jobIds], profile, prefs, historyId);
  await SearchHistory.updateOne(
    { _id: historyId },
    { status: 'completed', finishedAt: new Date(), totals: { fetched, unique: jobIds.size, relevant, newMatches } },
  );
  // The search is finished once it says so: allow the next one now, not after the notifications below.
  running.delete(String(userId));

  const { raw } = await loadMatchContext(userId);
  const alertMin = raw.alerts?.minScore ?? 70;
  if (raw.alerts?.enabled !== false && newMatches > 0) {
    const strong = await JobMatch.countDocuments({ user: userId, lastSearch: historyId, relevant: true, score: { $gte: alertMin }, firstSeenAt: { $gte: startedAt } });
    if (strong > 0) {
      await notify(userId, {
        type: 'new_matches',
        title: `${strong} new internship${strong === 1 ? '' : 's'} match you at ${alertMin}%+`,
        body: `Your latest search found ${newMatches} new relevant opportunities.`,
        link: `/results?search=${historyId}`,
      });
    }
  }
  await notify(userId, {
    type: 'search_completed',
    title: 'Search finished',
    body: `Found ${jobIds.size} unique listings, ${relevant} relevant to you.`,
    link: `/search/${historyId}`,
  }, { emailEligible: false });
}

/** Scores jobs for one user and stores the private JobMatch records. */
export async function scoreJobsForUser(
  userId: Types.ObjectId,
  jobIds: string[],
  profile: MatchProfile,
  prefs: MatchPreferences,
  searchId?: Types.ObjectId,
) {
  let relevant = 0;
  let newMatches = 0;
  const now = new Date();
  for (let i = 0; i < jobIds.length; i += 200) {
    const batch = await Job.find({ _id: { $in: jobIds.slice(i, i + 200) } }).lean();
    const existing = new Set(
      (await JobMatch.find({ user: userId, job: { $in: batch.map((b) => b._id) } }).select('job').lean()).map((m) => String(m.job)),
    );
    const ops = batch.map((job) => {
      const m = matchJob(job as never, profile, prefs);
      if (m.relevant) relevant++;
      if (m.relevant && !existing.has(String(job._id))) newMatches++;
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
  return { relevant: r.relevant, total: ids.length };
}

const METHOD: Record<SourceAdapter['mode'], string> = {
  api: 'Official API',
  feed: 'Public feed',
  external: 'External search links',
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
    // External platforms list the aggregator key that would bring their listings in.
    missingCredentials: a.mode === 'external' ? coverageMissingCredentials(a) : missingCredentials(a),
    coveredBy: a.coveredBy ?? [],
    configured: a.mode === 'external' || !missingCredentials(a).length,
    /** Can be queried from the server right now (implemented, keys present). */
    runnable: a.mode !== 'external' && !missingCredentials(a).length && Boolean(a.search),
    method: a.method ?? (a.loginRequired ? 'External search (login required)' : METHOD[a.mode]),
  }));
}

export { getAdapter, sourceStatus };
