import type { SourceAdapter } from './types.js';
import { remotive } from './remotive.js';
import { remoteok } from './remoteok.js';
import { himalayas } from './himalayas.js';
import { weworkremotely } from './weworkremotely.js';
import { arbeitnow } from './arbeitnow.js';
import { jobicy } from './jobicy.js';
import { simplify } from './simplify.js';
import { googlejobs } from './googlejobs.js';
import { adzuna } from './adzuna.js';
import { jooble } from './jooble.js';
import { companyboards } from './companyboards.js';
import { externalSources } from './external.js';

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
  arbeitnow,
  jobicy,
  googlejobs,
  adzuna,
  jooble,
  ...externalSources,
];

export function getAdapter(key: string): SourceAdapter | undefined {
  return ADAPTERS.find((a) => a.key === key);
}

export function sourceName(key: string): string {
  return getAdapter(key)?.name ?? key;
}

export type { SourceAdapter, RawJob, SearchQuery } from './types.js';
