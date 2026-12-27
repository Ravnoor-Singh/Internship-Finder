import { env } from '../config/env.js';
import { JobSource } from '../models/index.js';
import type { AccessPolicy, AnswerReport, RawJob, SearchQuery, SourceAdapter, SourceContext } from '../integrations/sources/types.js';
import { UpstreamError, type RequestOpts } from '../utils/http.js';
import { listingUrlProblem } from '../utils/listingUrl.js';
import { logger } from '../utils/logger.js';
import { buildSearchQuery } from './queryBuilder.js';

/**
 * Accurate integration states. A source is only "searchable" after a real
 * call to the provider returned listings; having an adapter file is not enough.
 */
export type SourceStatus =
  | 'searchable'
  | 'no_results'
  | 'needs_key'
  | 'external'
  | 'login_required'
  | 'terms_restricted'
  | 'robots_disallowed'
  | 'needs_authorization'
  | 'not_permitted'
  | 'rate_limited'
  | 'structure_changed'
  | 'unavailable'
  | 'error'
  | 'not_tested';

/** After this many failed runs in a row a source is shown as unavailable. */
export const UNAVAILABLE_AFTER = 3;

export interface SourceHealth {
  lastRunAt?: Date | null;
  lastSuccessAt?: Date | null;
  lastResultsAt?: Date | null;
  lastStatus?: string | null;
  lastError?: string | null;
  lastErrorKind?: string | null;
  lastCount?: number | null;
  lastTrigger?: string | null;
  consecutiveFailures?: number | null;
}

export function missingCredentials(a: SourceAdapter): string[] {
  if (a.mode === 'external') return [];
  if (a.missingCredentials) return a.missingCredentials();
  return a.isConfigured() ? [] : a.requiresCredentials ?? [];
}

const NOT_IMPORTED: Record<AccessPolicy['decision'], string> = {
  terms_restricted: 'The site’s terms do not allow automated collection.',
  robots_disallowed: 'The site’s robots.txt does not allow reading its listings.',
  login_required: 'The site needs a login, so we never search it automatically.',
  needs_authorization: 'We could not confirm that automated reading is allowed, so we do not do it.',
};

/** What would have to change before a link-only site can be read automatically. */
const NEEDED: Record<AccessPolicy['decision'], string> = {
  terms_restricted: 'Written permission from the site, or an official API or feed whose terms allow this use.',
  robots_disallowed: 'An official API or feed, or written permission to read the listing address that robots.txt blocks.',
  login_required: 'Partner API access agreed with the site. The app never signs in for you.',
  needs_authorization: 'A clear statement in the site’s terms, written permission, or an official API or feed.',
};

export function sourceStatus(a: SourceAdapter, h?: SourceHealth | null): { status: SourceStatus; note: string } {
  if (a.mode === 'external') {
    if (a.policy) return { status: a.policy.decision, note: `${NOT_IMPORTED[a.policy.decision]} Its search links open the site for you; listings are not imported.` };
    return { status: 'external', note: 'Opens a targeted search on the website itself. Its listings are not imported into your dashboard.' };
  }
  const missing = missingCredentials(a);
  if (missing.length) return { status: 'needs_key', note: `Not set up on this server yet (needs ${missing.join(' and ')}).` };
  if (!h || !h.lastStatus || h.lastStatus === 'never' || !h.lastRunAt) {
    return { status: 'not_tested', note: 'Ready, but not queried yet. Run a search or "Test connection" to verify it.' };
  }
  if (h.lastStatus === 'error') {
    const failures = h.consecutiveFailures ?? 1;
    if (h.lastErrorKind === 'rate_limit') {
      return { status: 'rate_limited', note: `${h.lastError ?? 'The provider is rate limiting requests.'} Searches use cached results or search links until it recovers.` };
    }
    if (h.lastErrorKind === 'not_permitted' || h.lastErrorKind === 'blocked') {
      return { status: 'not_permitted', note: `${h.lastError} We do not work around that; use the search links instead.` };
    }
    if (h.lastErrorKind === 'structure_changed') {
      return { status: 'structure_changed', note: `${h.lastError ?? 'The page layout changed.'} The reader needs an update; other sources are not affected.` };
    }
    if (failures >= UNAVAILABLE_AFTER) {
      return { status: 'unavailable', note: `Failed ${failures} times in a row. Last error: ${h.lastError ?? 'unknown'}` };
    }
    return { status: 'error', note: h.lastError ?? 'The last request failed.' };
  }
  if ((h.lastCount ?? 0) > 0) return { status: 'searchable', note: 'Returned real listings in its last request.' };
  // The request worked but found nothing for this query.
  return {
    status: 'no_results',
    note: h.lastResultsAt ? 'Connected. Its last request found no listings; earlier requests did.' : 'Connected, but it has not returned any listings yet.',
  };
}

/** Turns any adapter failure into a clear, key-free message. */
export function describeSourceError(a: SourceAdapter, err: unknown): { kind: string; message: string } {
  if (err instanceof UpstreamError) {
    const creds = a.requiresCredentials?.join(' / ');
    switch (err.kind) {
      case 'auth':
        return { kind: 'auth', message: creds ? `The provider rejected the API key (HTTP ${err.upstreamStatus}). Check ${creds}.` : `Access was refused (HTTP ${err.upstreamStatus}).` };
      case 'rate_limit':
        return { kind: 'rate_limit', message: 'Rate limit reached (HTTP 429). Results are cached; try again later.' };
      case 'not_found':
        return { kind: 'not_found', message: `The provider's endpoint was not found (HTTP ${err.upstreamStatus}). Its API may have changed.` };
      case 'server':
        return { kind: 'server', message: `The provider had a server error (HTTP ${err.upstreamStatus}). Usually temporary.` };
      case 'timeout':
        return { kind: 'timeout', message: `${err.message}. Usually temporary.` };
      case 'network':
        return { kind: 'network', message: `${err.message}. Check your internet connection.` };
      case 'malformed':
        return { kind: 'malformed', message: `${err.message}. Its API may have changed.` };
      default:
        return { kind: err.kind, message: err.message };
    }
  }
  const message = ((err as Error)?.message ?? 'Unknown error').replace(/(api_key|app_key|key)=[^&\s]+/gi, '$1=***').slice(0, 300);
  if (/timed out/i.test(message)) return { kind: 'timeout', message };
  return { kind: 'unknown', message };
}

/** A provider that answered HTTP 429 is left alone this long, by searches and by repeated test clicks. */
const RATE_LIMIT_PAUSE_MS = 5 * 60_000;

/** The message to show while a rate-limited source is paused, or undefined when it may be asked. */
export function rateLimitPause(h?: SourceHealth | null): string | undefined {
  if (h?.lastErrorKind !== 'rate_limit' || !h.lastRunAt) return undefined;
  const minutes = Math.ceil((h.lastRunAt.getTime() + RATE_LIMIT_PAUSE_MS - Date.now()) / 60_000);
  return minutes > 0 ? `The provider asked for fewer requests. It is not contacted again for ${minutes} more minute${minutes === 1 ? '' : 's'}.` : undefined;
}

/** A context that notes how the source's answer came about: from a cache, incomplete, read when. */
export function observeAnswer({ http }: SourceContext): { ctx: SourceContext; info: () => AnswerReport } {
  let reused = false;
  let fetched = false;
  let said: AnswerReport = {};
  const watch = (o?: RequestOpts): RequestOpts => ({ ...o, onAnswer: (cached) => (cached ? (reused = true) : (fetched = true)) });
  return {
    ctx: {
      http: {
        getJson: (url, o) => http.getJson(url, watch(o)),
        getText: (url, o) => http.getText(url, watch(o)),
        postJson: (url, body, o) => http.postJson(url, body, watch(o)),
      },
      report: (r) => (said = { ...said, ...r }),
    },
    info: () => ({ cached: reused && !fetched, partial: false, ...said }),
  };
}

export async function recordSuccess(a: SourceAdapter, count: number, durationMs: number, trigger: 'search' | 'test', answer: AnswerReport & { internships?: number } = {}) {
  const now = new Date();
  // A reused answer does not make the source's data newer.
  const fetchedAt = answer.readAt ?? (answer.cached ? undefined : now);
  await JobSource.updateOne(
    { key: a.key },
    {
      $set: {
        name: a.name,
        lastRunAt: now,
        lastSuccessAt: now,
        ...(count > 0 ? { lastResultsAt: now } : {}),
        lastStatus: 'ok',
        lastCount: count,
        lastInternships: answer.internships,
        lastCached: Boolean(answer.cached),
        lastPartial: Boolean(answer.partial),
        ...(fetchedAt ? { lastFetchedAt: fetchedAt } : {}),
        lastDurationMs: durationMs,
        lastTrigger: trigger,
        lastError: '',
        lastErrorKind: '',
        consecutiveFailures: 0,
      },
      $inc: { totalRuns: 1 },
    },
    { upsert: true },
  );
}

export async function recordFailure(a: SourceAdapter, err: unknown, durationMs: number, trigger: 'search' | 'test') {
  const { kind, message } = describeSourceError(a, err);
  logger.warn(`Source ${a.key} failed (${kind}): ${message}`);
  await JobSource.updateOne(
    { key: a.key },
    {
      $set: { name: a.name, lastRunAt: new Date(), lastStatus: 'error', lastError: message, lastErrorKind: kind, lastDurationMs: durationMs, lastTrigger: trigger },
      $inc: { totalRuns: 1, consecutiveFailures: 1 },
    },
    { upsert: true },
  );
  return { kind, message };
}

/** A broad, internship-focused query used for "Test connection", so results do not depend on one user's settings. */
export function probeQuery(): SearchQuery {
  return buildSearchQuery({
    roles: ['Software Engineer Intern'],
    skills: ['JavaScript', 'Python', 'React'],
    countries: [],
    cities: [],
    workModes: ['remote', 'hybrid', 'onsite'],
    remoteWorldwide: true,
    internshipTypes: ['internship'],
    experienceLevels: ['internship', 'entry'],
    datePostedWithinDays: 0,
  });
}

const SOURCE_TIMEOUT_MS = 45_000;
/** The scraping service may first have to wake up, so it gets its own limit. */
export const sourceTimeoutMs = (a: SourceAdapter) => (a.mode === 'scrape' ? env.SCRAPLING_SERVICE_TIMEOUT_MS + 1000 : SOURCE_TIMEOUT_MS);

export function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export interface TestResult {
  key: string;
  name: string;
  status: SourceStatus;
  note: string;
  /** Usable listings that fit the test query. */
  count: number;
  /** Listings the source returned in total, when it says so. */
  parsed?: number;
  /** How many of the returned listings are internships. */
  internships?: number;
  durationMs: number;
  /** When this test finished. */
  checkedAt: string;
  /** The answer was reused from a cache; the source was not asked now. */
  cached?: boolean;
  /** When the source itself was read, for sources that say so. */
  readAt?: string;
  partial?: boolean;
  samples: { title: string; company: string; location?: string; applyUrl: string }[];
  /** A safe message, with a short code such as "timeout" or "rate_limit". */
  error?: string;
  errorCode?: string;
  /** Link-only sites: the recorded decision. No request was sent. */
  policyCheck?: { decision: AccessPolicy['decision']; url: string; checkedOn: string; needed: string };
  /** Link-only sites: their homepage and generated search links, checked offline (https, on the site or a Google search). */
  linkCheck?: { total: number; valid: number; invalid: string[] };
}

/** A generated search link is usable when it is https and opens one of the source's own sites or a Google search. */
export function isSafeSearchLink(url: string, ...ownPages: string[]): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const own = ownPages.map((p) => new URL(p).hostname.replace(/^www\./, '').split('.').slice(-2).join('.'));
    return u.protocol === 'https:' && !u.username && (host === 'google.com' || own.some((site) => host === site || host.endsWith(`.${site}`)));
  } catch {
    return false;
  }
}

/** The same minimum a listing needs to be stored: a title, a company and a public web address. */
const isUsable = (j: RawJob) => Boolean(j.title?.trim() && j.company?.trim()) && !listingUrlProblem(j.applyUrl);

/** The usable listings that are still open. Tests and searches count the same ones. */
export function openListings(a: SourceAdapter, all: RawJob[]): RawJob[] {
  const usable = all.filter(isUsable);
  if (all.length && !usable.length) throw new UpstreamError(`${a.name} answered, but its listings have no title, company or valid link`, 'structure_changed');
  return usable.filter((j) => !j.deadline || j.deadline.getTime() > Date.now());
}

/** Link-only sites: reports the recorded policy and checks the search links offline. Sends no request. */
function checkPolicy(a: SourceAdapter): Partial<TestResult> {
  const links = [{ label: 'Homepage', url: a.homepage }, ...(a.externalLinks?.(probeQuery()) ?? [])];
  // The policy page counts as the source's own site: Y Combinator uses two domains.
  const bad = links.filter((l) => !isSafeSearchLink(l.url, a.homepage, ...(a.policy ? [a.policy.url] : [])));
  return {
    ...(a.policy ? { policyCheck: { ...a.policy, needed: NEEDED[a.policy.decision] } } : {}),
    linkCheck: { total: links.length, valid: links.length - bad.length, invalid: bad.map((l) => l.label) },
    ...(bad.length ? { error: `${bad.length} of ${links.length} links are not valid`, errorCode: 'invalid_link' } : {}),
  };
}

/** Calls one source for real with the probe query and records the outcome. Listings are not stored. */
export async function testSource(a: SourceAdapter, ctx: SourceContext): Promise<TestResult> {
  const base = { key: a.key, name: a.name, count: 0, durationMs: 0, samples: [], checkedAt: new Date().toISOString() };
  if (a.mode === 'external' || !a.search) return { ...base, ...sourceStatus(a), ...checkPolicy(a) };
  if (missingCredentials(a).length) return { ...base, ...sourceStatus(a) };
  const health = () => JobSource.findOne({ key: a.key }).lean();
  const before = await health();
  const paused = rateLimitPause(before);
  if (paused) return { ...base, ...sourceStatus(a, before), error: paused, errorCode: 'rate_limit' };

  const started = Date.now();
  const answer = observeAnswer(ctx);
  const details = () => {
    const { readAt, ...info } = answer.info();
    return { ...info, readAt: readAt?.toISOString(), checkedAt: new Date().toISOString() };
  };
  try {
    const jobs = openListings(a, await withTimeout(a.search(probeQuery(), answer.ctx), sourceTimeoutMs(a), `${a.name} timed out after ${Math.round(sourceTimeoutMs(a) / 1000)}s`));
    const durationMs = Date.now() - started;
    const internships = jobs.filter((j) => j.isInternship).length;
    await recordSuccess(a, jobs.length, durationMs, 'test', { ...answer.info(), internships });
    return {
      ...base,
      ...sourceStatus(a, await health()),
      ...details(),
      count: jobs.length,
      internships,
      durationMs,
      // Show internships first: general boards also return roles that matching later hides.
      samples: [...jobs]
        .sort((x, y) => Number(Boolean(y.isInternship)) - Number(Boolean(x.isInternship)))
        .slice(0, 3)
        .map((j) => ({ title: j.title, company: j.company, location: j.location || undefined, applyUrl: j.applyUrl })),
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const { kind, message } = await recordFailure(a, err, durationMs, 'test');
    return { ...base, ...sourceStatus(a, await health()), ...details(), durationMs, error: message, errorCode: kind };
  }
}

/** Every catalogued source counted once, by what its test showed. */
export interface TestSummary {
  withListings: number;
  empty: number;
  failed: number;
  needsConfiguration: number;
  /** Link-only sites, which are never tested. */
  policyOnly: number;
}

export function summarizeTests(results: TestResult[], policyOnly: number): TestSummary {
  const needsConfiguration = results.filter((r) => r.status === 'needs_key').length;
  const failed = results.filter((r) => r.error).length;
  const withListings = results.filter((r) => !r.error && r.count > 0).length;
  return { withListings, empty: results.length - withListings - failed - needsConfiguration, failed, needsConfiguration, policyOnly };
}
