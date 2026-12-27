export interface User {
  id: string;
  name: string;
  email: string;
  notificationSettings?: { inApp: boolean; email: boolean };
  createdAt?: string;
}

export interface Stipend {
  min?: number;
  max?: number;
  currency?: string;
  period?: string;
  disclosed?: boolean;
  unpaid?: boolean;
  raw?: string;
}

export interface SourceRef {
  source: string;
  sourceName?: string;
  url?: string;
  externalId?: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
}

export interface Job {
  _id: string;
  title: string;
  company: string;
  companyLogo?: string;
  companyUrl?: string;
  description?: string;
  summary?: string;
  location?: string;
  countries: string[];
  workMode: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  remoteScope?: 'worldwide' | 'restricted' | 'unknown';
  remoteRegions?: string[];
  employmentType?: string;
  isInternship?: boolean;
  experienceLevel?: string;
  experienceText?: string;
  duration?: string;
  stipend?: Stipend;
  skills: string[];
  tags?: string[];
  postedAt?: string;
  deadline?: string;
  applyUrl: string;
  sources: SourceRef[];
  primarySource?: string;
  manualImport?: boolean;
  verification?: { status: 'active' | 'possibly_expired' | 'expired' | 'unverified'; lastCheckedAt?: string; httpStatus?: number; note?: string; failCount?: number };
}

export interface ComponentScore {
  score: number;
  weight: number;
  note: string;
}

export interface Match {
  _id: string;
  job: Job;
  score: number;
  breakdown?: Record<string, ComponentScore> & { eligibilityFactor?: number };
  reasons: string[];
  issues: string[];
  matchingSkills: string[];
  missingSkills: string[];
  relevant: boolean;
  hardFiltered: boolean;
  excluded: boolean;
  matchedRoles: string[];
  stipendMonthly?: number;
  saved?: boolean;
  applicationStatus?: ApplicationStatus | null;
  firstSeenAt?: string;
}

export type ApplicationStatus =
  | 'saved'
  | 'interested'
  | 'applied'
  | 'interview_scheduled'
  | 'interviewing'
  | 'rejected'
  | 'offer_received'
  | 'not_interested';

export interface Application {
  _id: string;
  job: Job;
  status: ApplicationStatus;
  notes: string;
  appliedAt?: string;
  interviewAt?: string;
  followUpAt?: string;
  history: { status: string; at: string }[];
  match?: { score: number } | null;
  updatedAt: string;
}

export interface SourceRun {
  key: string;
  name: string;
  mode: string;
  status: 'pending' | 'running' | 'ok' | 'error' | 'skipped' | 'external';
  found: number;
  error?: string;
  durationMs?: number;
  externalLinks: { label: string; url: string }[];
  coverage?: SearchCoverage;
}

export interface SearchRecord {
  _id: string;
  trigger: 'manual' | 'scheduled';
  status: 'queued' | 'running' | 'completed' | 'failed';
  roles: string[];
  queries: string[];
  sources: SourceRun[];
  totals: { fetched: number; cached?: number; unique: number; relevant: number; newMatches: number };
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
}

export interface SourceInfo {
  key: string;
  name: string;
  homepage: string;
  mode: 'api' | 'feed' | 'scrape' | 'external';
  description: string;
  accessNotes: string;
  regions: string[];
  internshipFocused: boolean;
  requiresCredentials: string[];
  /** Environment variables that are not set right now. */
  missingCredentials: string[];
  configured: boolean;
  /** Can be queried by the server right now (implemented and keys present). */
  runnable: boolean;
  /** Human label for how it is accessed, e.g. "Official API". */
  method: string;
  /** Verified integration state, from real requests to the provider. */
  status: SourceStatus;
  statusNote: string;
  /** Link-only sites: the page behind the decision not to import. */
  policyUrl?: string;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastResultsAt?: string;
  lastStatus: string;
  lastError?: string;
  lastErrorKind?: string;
  lastCount: number;
  /** How many of them were internships. */
  lastInternships?: number;
  /** The last answer was reused from a cache. */
  lastCached?: boolean;
  /** The last answer left some listings out. */
  lastPartial?: boolean;
  lastDurationMs?: number;
  /** Until then searches reuse the last answer instead of asking the source again. */
  freshUntil?: string;
  lastTrigger?: 'search' | 'test';
  consecutiveFailures: number;
  externalLinks: { label: string; url: string }[];
}

/** What a source searched in one search run ("role · country"), left out for its budget, or could not serve. */
export interface SearchCoverage {
  searched: string[];
  skipped: string[];
  unsupported: string[];
  /** Searches that failed at the provider; the listings of the others were kept. */
  failed?: { query: string; reason: string }[];
}

export type SourceStatus = 'searchable' | 'no_results' | 'needs_key' | 'external' | 'login_required' | 'terms_restricted' | 'robots_disallowed' | 'needs_authorization' | 'not_permitted' | 'structure_changed' | 'rate_limited' | 'unavailable' | 'error' | 'not_tested';

export interface SourceTestResult {
  key: string;
  name: string;
  status: SourceStatus;
  note: string;
  /** Usable listings that fit the test query. */
  count: number;
  /** Listings the source returned in total, when it says so. */
  parsed?: number;
  internships?: number;
  durationMs: number;
  checkedAt: string;
  /** The answer was reused from a cache; the source was not asked now. */
  cached?: boolean;
  /** When the source itself was read, for sources that say so. */
  readAt?: string;
  partial?: boolean;
  samples: { title: string; company: string; location?: string; applyUrl: string }[];
  error?: string;
  errorCode?: string;
  /** Link-only sites: the recorded decision. No request was sent. */
  policyCheck?: { decision: SourceStatus; url: string; checkedOn: string; needed: string };
  /** Link-only sites: their homepage and search links, checked without calling the site. */
  linkCheck?: { total: number; valid: number; invalid: string[] };
}

/** "Refresh sources": every source counted once. */
export interface SourceTestSummary {
  withListings: number;
  empty: number;
  failed: number;
  needsConfiguration: number;
  policyOnly: number;
}

export interface ResumeAnalysis {
  summary: string;
  skills: string[];
  softSkills: string[];
  education: { institution: string; degree: string; field: string; startYear: string; endYear: string; score: string }[];
  experience: { title: string; company: string; duration: string; description: string }[];
  projects: { name: string; description: string; technologies: string[] }[];
  qualifications: string[];
  keywords: string[];
  yearsOfExperience: number;
  analyzedBy: 'rules' | 'ai';
  analyzedAt?: string;
}

export interface Resume {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  textLength: number;
  analysis: ResumeAnalysis;
  editedByUser: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Preferences {
  roles: string[];
  stipend: { min: number; max: number; currency: string; paidOnly: boolean; includeUnpaid: boolean; includeUndisclosed: boolean };
  workModes: string[];
  remoteWorldwide: boolean;
  remoteEligibility: 'india' | 'anywhere';
  homeCountry: string;
  locations: { country: string; city: string }[];
  durationMonths: { min: number; max: number };
  startDate?: string | null;
  experienceLevels: string[];
  requiredSkills: string[];
  excludedKeywords: string[];
  datePostedWithinDays: number;
  workAuthorization: string;
  needsVisaSponsorship: boolean;
  internshipTypes: string[];
  sources: string[];
  schedule: { enabled: boolean; frequency: 'daily' | 'weekly'; hour: number; dayOfWeek: number; nextRunAt?: string; lastRunAt?: string };
  alerts: { enabled: boolean; minScore: number };
}

export interface Report {
  _id: string;
  filename: string;
  jobCount: number;
  size: number;
  format: 'pdf' | 'csv';
  filters: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationItem {
  _id: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdAt: string;
}
