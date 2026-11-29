import type { HttpClient } from '../../utils/http.js';
import type { StipendInfo, WorkMode } from '../../utils/jobParse.js';

/** A listing as returned by an adapter, before normalisation/dedupe. */
export interface RawJob {
  externalId: string;
  title: string;
  company: string;
  companyLogo?: string;
  companyUrl?: string;
  description?: string; // plain text (adapters convert HTML)
  location?: string;
  countries?: string[];
  workMode?: WorkMode;
  remoteScope?: 'worldwide' | 'restricted' | 'unknown';
  remoteRegions?: string[];
  employmentType?: string;
  isInternship?: boolean;
  experienceLevel?: string;
  duration?: string;
  stipend?: StipendInfo;
  tags?: string[];
  postedAt?: Date;
  deadline?: Date;
  applyUrl: string; // original application URL
  sourceUrl?: string; // listing page on the source (attribution link)
  via?: string; // e.g. "LinkedIn" when a listing was found through an aggregator
}

export interface SearchQuery {
  roles: string[];
  /** Title variations searched for (shown to the user). */
  variants: string[];
  /** Short search phrases for APIs that take a text query (most relevant first). */
  queries: string[];
  /** Lower-cased terms; a listing is relevant if its title contains one. */
  titleTerms: string[];
  /** Lower-cased candidate skills, used as a secondary relevance signal. */
  skillTerms: string[];
  countries: string[];
  cities: string[];
  remote: boolean;
  internshipFocus: boolean;
  postedWithinDays: number;
  /** False when the user chose no roles and `roles` holds the default role. */
  rolesFromUser?: boolean;
}

/** What a provider searched for one user search, and what it left out (budget or unsupported). */
export interface SearchCoverage {
  searched: string[];
  skipped: string[];
  unsupported: string[];
  /** Searches that ran but failed at the provider (their listings are missing; the others are kept). */
  failed?: { query: string; reason: string }[];
}

export interface SourceContext {
  http: HttpClient;
  /** Receives the provider's search coverage, when the caller wants it (search runs do). */
  report?: (coverage: SearchCoverage) => void;
}

export type SourceMode = 'api' | 'feed' | 'external';

export interface ExternalLink {
  label: string;
  url: string;
}

export interface SourceAdapter {
  key: string;
  name: string;
  homepage: string;
  mode: SourceMode;
  description: string;
  /** How we access it and what the provider's terms ask of us. */
  accessNotes: string;
  /** Environment variables needed (credentialed adapters). */
  requiresCredentials?: string[];
  /** Which of the required environment variables are not set right now. */
  missingCredentials?: () => string[];
  regions: string[];
  /**
   * External platforms only: keys of aggregator adapters whose results include
   * this platform's listings (marked with `via`), so they can appear in-app.
   */
  coveredBy?: string[];
  /** External platforms only: the site needs a login to search or view listings. */
  loginRequired?: boolean;
  /** How it is accessed, when the mode alone does not say it (e.g. "Aggregator API"). */
  method?: string;
  internshipFocused?: boolean;
  isConfigured(): boolean;
  search?(q: SearchQuery, ctx: SourceContext): Promise<RawJob[]>;
  externalLinks?(q: SearchQuery): ExternalLink[];
}

/** Relevance gate for feeds that cannot be searched server-side. */
export function isRelevant(q: SearchQuery, title: string, tags: string[] = [], extra = ''): boolean {
  const t = title.toLowerCase();
  if (q.titleTerms.some((term) => t.includes(term))) return true;
  const tagText = `${tags.join(' ')} ${extra}`.toLowerCase();
  const skillHits = q.skillTerms.filter((s) => s.length > 2 && (t.includes(s) || tagText.includes(s))).length;
  return skillHits >= 2;
}

export function withinDays(d: Date | undefined, days: number): boolean {
  if (!days || !d) return true;
  return Date.now() - d.getTime() <= days * 86400e3;
}
