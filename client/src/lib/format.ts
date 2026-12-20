import type { ApplicationStatus, Stipend } from './types';

export const WORK_MODE_LABEL: Record<string, string> = {
  remote: 'Remote',
  wfh: 'Work from home',
  hybrid: 'Hybrid',
  onsite: 'On-site',
  flexible: 'Flexible',
  unknown: 'Not stated',
};

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  saved: 'Saved',
  interested: 'Interested',
  applied: 'Applied',
  interview_scheduled: 'Interview scheduled',
  interviewing: 'Interviewing',
  rejected: 'Rejected',
  offer_received: 'Offer received',
  not_interested: 'Not interested',
};

export const STATUS_ORDER: ApplicationStatus[] = ['saved', 'interested', 'applied', 'interview_scheduled', 'interviewing', 'offer_received', 'rejected', 'not_interested'];

export const VERIFY_LABEL: Record<string, string> = {
  active: 'Active',
  possibly_expired: 'Possibly expired',
  expired: 'Expired',
  unverified: 'Unverified',
};

const n = (v: number) => Math.round(v).toLocaleString('en-US');

export function formatStipend(s?: Stipend): string {
  if (!s) return 'Not disclosed';
  if (s.unpaid) return 'Unpaid';
  if (!s.disclosed || (!s.min && !s.max)) return 'Not disclosed';
  const range = s.min && s.max && s.min !== s.max ? `${n(s.min)}–${n(s.max)}` : n((s.max ?? s.min)!);
  const per = ({ month: '/mo', year: '/yr', week: '/wk', hour: '/hr' } as Record<string, string>)[s.period ?? ''] ?? '';
  return `${s.currency ?? ''} ${range}${per}`.trim();
}

export function formatMoney(v: number | undefined, currency: string) {
  return v === undefined || v === null ? '—' : `${currency} ${n(v)}`;
}

export function formatDate(d?: string | null, withYear = true) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

export function formatDateTime(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(d?: string | null) {
  if (!d) return '—';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return formatDate(d);
}

export function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

export function locationText(job: { location?: string; countries?: string[]; workMode?: string; remoteScope?: string }) {
  if (job.location) return job.location;
  if (job.workMode === 'remote') return job.remoteScope === 'worldwide' ? 'Remote · Worldwide' : 'Remote';
  return job.countries?.join(', ') || 'Not stated';
}

export function scoreTone(score: number) {
  if (score >= 75) return { text: 'text-emerald-700', bg: 'bg-emerald-50', ring: 'stroke-emerald-500', border: 'border-emerald-200' };
  if (score >= 50) return { text: 'text-brand-700', bg: 'bg-brand-50', ring: 'stroke-brand-500', border: 'border-brand-200' };
  return { text: 'text-amber-700', bg: 'bg-amber-50', ring: 'stroke-amber-500', border: 'border-amber-200' };
}

export const COUNTRY_OPTIONS = [
  'India', 'Singapore', 'Switzerland', 'Norway', 'Germany', 'Netherlands', 'United Kingdom', 'France', 'Sweden', 'Denmark',
  'Finland', 'Other European countries', 'United States', 'Canada', 'Ireland', 'Spain', 'Portugal', 'Italy', 'Poland', 'Austria',
  'Belgium', 'Australia', 'United Arab Emirates', 'Japan',
];

export const ROLE_SUGGESTIONS = [
  'Full Stack Developer Intern', 'MERN Stack Developer Intern', 'Frontend Developer Intern', 'Backend Developer Intern',
  'Software Engineer Intern', 'Web Developer Intern', 'AI/ML Intern', 'Data Analyst Intern', 'Python Developer Intern',
  'Java Developer Intern', 'DevOps Intern', 'UI/UX Designer Intern',
];

export const SKILL_SUGGESTIONS = ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Express', 'MongoDB', 'Python', 'Java', 'C++', 'HTML', 'CSS', 'SQL', 'Git', 'GitHub', 'AI/ML', 'Next.js', 'Docker', 'AWS', 'Figma'];

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'CHF', 'NOK', 'SEK', 'DKK', 'CAD', 'AUD'];

/** Only http(s) links are ever rendered as links (never javascript:, data: or relative URLs from listings). */
export function safeHref(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Days until a date (negative when past), or null. */
export function daysUntil(d?: string | null): number | null {
  if (!d) return null;
  return Math.ceil((new Date(d).getTime() - Date.now()) / 86400e3);
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
