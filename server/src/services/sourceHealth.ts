import { env } from '../config/env.js';
import { JobSource } from '../models/index.js';
import type { AccessPolicy, SearchQuery, SourceAdapter, SourceContext } from '../integrations/sources/types.js';
import { UpstreamError } from '../utils/http.js';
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

export async function recordSuccess(a: SourceAdapter, count: number, durationMs: number, trigger: 'search' | 'test') {
  const now = new Date();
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
  count: number;
  /** How many of the returned listings are internships. */
  internships?: number;
  durationMs: number;
  samples: { title: string; company: string; applyUrl: string }[];
  error?: string;
  /** Link-only sources: their generated search links, checked offline (https, on the site or a Google search). */
  linkCheck?: { total: number; valid: number; invalid: string[] };
}

/** A generated search link is usable when it is https and opens the site itself or a Google search. */
export function isSafeSearchLink(url: string, homepage: string): boolean {
  try {
    const u = new URL(url);
    const site = new URL(homepage).hostname.replace(/^www\./, '').split('.').slice(-2).join('.');
    const host = u.hostname.replace(/^www\./, '');
    return u.protocol === 'https:' && !u.username && (host === site || host.endsWith(`.${site}`) || host === 'google.com');
  } catch {
    return false;
  }
}

/** Calls one source for real with the probe query and records the outcome. */
export async function testSource(a: SourceAdapter, ctx: SourceContext): Promise<TestResult> {
  const base = { key: a.key, name: a.name, count: 0, durationMs: 0, samples: [] as TestResult['samples'] };
  if (a.mode === 'external' || !a.search) {
    // Nothing to call: check the search links it generates instead (no request is made).
    const links = a.externalLinks?.(probeQuery()) ?? [];
    const bad = links.filter((l) => !isSafeSearchLink(l.url, a.homepage));
    return {
      ...base,
      ...sourceStatus(a),
      linkCheck: { total: links.length, valid: links.length - bad.length, invalid: bad.map((l) => l.label) },
      ...(links.length && !bad.length ? {} : { error: links.length ? `${bad.length} of ${links.length} search links are not valid` : 'No search links were generated' }),
    };
  }
  const missing = missingCredentials(a);
  if (missing.length) return { ...base, ...sourceStatus(a) };
  const started = Date.now();
  try {
    const jobs = await withTimeout(a.search(probeQuery(), ctx), sourceTimeoutMs(a), `${a.name} timed out after ${Math.round(sourceTimeoutMs(a) / 1000)}s`);
    const durationMs = Date.now() - started;
    await recordSuccess(a, jobs.length, durationMs, 'test');
    const h = await JobSource.findOne({ key: a.key }).lean();
    return {
      ...base,
      ...sourceStatus(a, h),
      count: jobs.length,
      internships: jobs.filter((j) => j.isInternship).length,
      durationMs,
      // Show internships first: general boards also return roles that matching later hides.
      samples: [...jobs]
        .sort((a, b) => Number(Boolean(b.isInternship)) - Number(Boolean(a.isInternship)))
        .slice(0, 3)
        .map((j) => ({ title: j.title, company: j.company, applyUrl: j.applyUrl })),
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const { message } = await recordFailure(a, err, durationMs, 'test');
    const h = await JobSource.findOne({ key: a.key }).lean();
    return { ...base, ...sourceStatus(a, h), durationMs, error: message };
  }
}
