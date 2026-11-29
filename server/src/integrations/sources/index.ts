import type { SourceAdapter } from './types.js';
import { remotive } from './remotive.js';
import { remoteok } from './remoteok.js';
import { himalayas } from './himalayas.js';
import { weworkremotely } from './weworkremotely.js';
import { simplify } from './simplify.js';
import { companyboards } from './companyboards.js';
import { googlejobs } from './googlejobs.js';
import { adzuna } from './adzuna.js';
import { jooble } from './jooble.js';
import { externalSources } from './external.js';
import { boardSources } from './serpboards.js';

/**
 * Every source is an independent adapter. To add a website, write an adapter
 * that implements SourceAdapter and add it to this list – nothing else changes.
 */
export const ADAPTERS: SourceAdapter[] = [
  himalayas,
  weworkremotely,
  simplify,
  companyboards,
  remotive,
  remoteok,
  // Aggregators: skipped until their API key is set. They bring in listings from
  // LinkedIn, Indeed, Glassdoor and other sites that cannot be searched directly.
  googlejobs,
  adzuna,
  jooble,
  // Startup boards without an API, searched through SerpApi (Google's index), with search links as fallback.
  ...boardSources,
  ...externalSources,
];

export function getAdapter(key: string): SourceAdapter | undefined {
  return ADAPTERS.find((a) => a.key === key);
}

/**
 * Display names for sources that were removed from the app. Jobs and search
 * history saved before the removal keep their source reference, so they still
 * show a readable name; these keys are never searched again.
 */
const RETIRED_SOURCE_NAMES: Record<string, string> = {
  arbeitnow: 'Arbeitnow',
  jobicy: 'Jobicy',
};

export function sourceName(key: string): string {
  return getAdapter(key)?.name ?? RETIRED_SOURCE_NAMES[key] ?? key;
}

/** Keeps only keys of sources that exist today (drops removed or unknown ones). */
export function activeSourceKeys(keys: string[] | undefined | null): string[] {
  return (keys ?? []).filter((k) => Boolean(getAdapter(k)));
}

export type { SourceAdapter, RawJob, SearchQuery } from './types.js';
