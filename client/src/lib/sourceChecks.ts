/**
 * The dates on the Job sources page mean different things, so they are never
 * swapped for one another:
 *  - last check:   the last request that worked (`lastSuccessAt`), with or without listings
 *  - last results: the last request that returned listings (`lastResultsAt`)
 *  - last attempt: the last request at all (`lastRunAt`), which may have failed
 * Pure (no React), so it can be tested on its own.
 */
export interface SourceCheckFields {
  mode: 'api' | 'feed' | 'scrape' | 'external';
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastResultsAt?: string;
  /** "ok", "error" or "never" for the last attempt. */
  lastStatus: string;
}

export type SourceCheckSummary =
  /** A link-only source: it is never queried. */
  | { kind: 'not_queried' }
  /** No request has ever been made. */
  | { kind: 'never_checked' }
  /** Requests were made but none worked yet. */
  | { kind: 'never_succeeded'; lastAttemptAt: string }
  /** At least one request worked. `lastResultsAt` is absent when none returned listings. */
  | { kind: 'checked'; lastCheckedAt: string; lastResultsAt?: string; lastAttemptFailedAt?: string };

export function summarizeSourceChecks(s: SourceCheckFields): SourceCheckSummary {
  if (s.mode === 'external') return { kind: 'not_queried' };
  if (s.lastSuccessAt) {
    // The latest attempt failed after the last good check: say so, without hiding the good check.
    const failedLater = s.lastStatus === 'error' && s.lastRunAt && new Date(s.lastRunAt).getTime() > new Date(s.lastSuccessAt).getTime();
    return {
      kind: 'checked',
      lastCheckedAt: s.lastSuccessAt,
      ...(s.lastResultsAt ? { lastResultsAt: s.lastResultsAt } : {}),
      ...(failedLater ? { lastAttemptFailedAt: s.lastRunAt } : {}),
    };
  }
  if (s.lastRunAt) return { kind: 'never_succeeded', lastAttemptAt: s.lastRunAt };
  return { kind: 'never_checked' };
}
