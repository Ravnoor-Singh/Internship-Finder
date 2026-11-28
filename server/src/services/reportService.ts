import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Types } from 'mongoose';
import { reportsDir } from '../config/env.js';
import { JobMatch, PDFReport, SavedJob, User } from '../models/index.js';
import { buildReportPdf, type ReportJob } from './pdfService.js';
import { loadMatchContext } from './userContext.js';
import { badRequest } from '../utils/errors.js';

export interface ReportFilters {
  scope: 'all' | 'shortlisted' | 'relevant';
  minScore?: number;
  roles?: string[];
  countries?: string[];
  workModes?: string[];
  sources?: string[];
  limit?: number;
}

const MODE_LABEL: Record<string, string> = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Not stated' };

function stipendText(st: { min?: number | null; max?: number | null; currency?: string | null; period?: string | null; disclosed?: boolean | null; unpaid?: boolean | null } | undefined) {
  if (!st) return 'Not disclosed';
  if (st.unpaid) return 'Unpaid';
  if (!st.disclosed || (!st.min && !st.max)) return 'Not disclosed';
  const n = (v: number) => Math.round(v).toLocaleString('en-US');
  const range = st.min && st.max && st.min !== st.max ? `${n(st.min)} – ${n(st.max)}` : n((st.max ?? st.min)!);
  const per = { month: ' / month', year: ' / year', week: ' / week', hour: ' / hour' }[st.period ?? ''] ?? '';
  return `${st.currency ?? ''} ${range}${per}`.trim();
}

/** Loads the user's matches with the report filters applied, best first. */
export async function selectMatchesForReport(userId: Types.ObjectId, f: ReportFilters) {
  const q: Record<string, unknown> = { user: userId, excluded: false };
  if (f.scope === 'relevant') q.relevant = true;
  if (f.minScore) q.score = { $gte: f.minScore };
  if (f.scope === 'shortlisted') {
    const saved = await SavedJob.find({ user: userId }).select('job').lean();
    q.job = { $in: saved.map((s) => s.job) };
  }
  if (f.roles?.length) q.matchedRoles = { $in: f.roles };
  const matches = await JobMatch.find(q)
    .sort({ score: -1 })
    .limit(Math.min(f.limit ?? 300, 500))
    .populate('job')
    .lean();
  return matches.filter((m) => {
    const j = m.job as unknown as { countries?: string[]; workMode?: string; sources?: { source: string }[] } | null;
    if (!j) return false;
    if (f.countries?.length && !j.countries?.some((c) => f.countries!.includes(c)) && !(f.countries.includes('Remote Worldwide') && j.workMode === 'remote')) return false;
    if (f.workModes?.length && !f.workModes.includes(j.workMode ?? 'unknown')) return false;
    if (f.sources?.length && !j.sources?.some((s) => f.sources!.includes(s.source))) return false;
    return true;
  });
}

export function toReportJob(m: Awaited<ReturnType<typeof selectMatchesForReport>>[number]): ReportJob {
  const j = m.job as unknown as Record<string, any>;
  return {
    title: j.title,
    company: j.company,
    score: m.score,
    stipendText: stipendText(j.stipend),
    currency: j.stipend?.currency ?? '',
    location: j.location || (j.countries ?? []).join(', '),
    workMode: j.workMode ?? 'unknown',
    duration: j.duration ?? '',
    requiredSkills: j.skills ?? [],
    matchingSkills: m.matchingSkills ?? [],
    missingSkills: m.missingSkills ?? [],
    reasons: m.reasons ?? [],
    issues: m.issues ?? [],
    summary: j.summary ?? '',
    experience: [j.experienceLevel && j.experienceLevel !== 'unknown' ? `${j.experienceLevel[0].toUpperCase()}${j.experienceLevel.slice(1)} level` : '', j.experienceText ?? '']
      .filter(Boolean)
      .join(' · '),
    sources: (j.sources ?? []).map((s: { sourceName?: string; source: string; url?: string }) => ({ name: s.sourceName ?? s.source, url: s.url })),
    postedAt: j.postedAt,
    deadline: j.deadline,
    applyUrl: j.applyUrl,
    verification: { status: j.verification?.status ?? 'unverified', lastCheckedAt: j.verification?.lastCheckedAt },
  };
}

function describeFilters(f: ReportFilters): string[] {
  const out = [{ all: 'All discovered internships', shortlisted: 'Shortlisted only', relevant: 'Relevant matches only' }[f.scope]];
  if (f.minScore) out.push(`Match at least ${f.minScore}%`);
  if (f.roles?.length) out.push(`Roles: ${f.roles.join(', ')}`);
  if (f.countries?.length) out.push(`Countries: ${f.countries.join(', ')}`);
  if (f.workModes?.length) out.push(`Work modes: ${f.workModes.map((m) => MODE_LABEL[m] ?? m).join(', ')}`);
  if (f.sources?.length) out.push(`Sources: ${f.sources.join(', ')}`);
  return out;
}

async function uniqueFilename(userId: Types.ObjectId, base: string, ext: string) {
  const count = await PDFReport.countDocuments({ user: userId, filename: new RegExp(`^${base}(_\\d+)?\\.${ext}$`) });
  return count ? `${base}_${count + 1}.${ext}` : `${base}.${ext}`;
}

export async function generatePdfReport(userId: Types.ObjectId, filters: ReportFilters) {
  const [user, { prefs }] = await Promise.all([User.findById(userId).lean(), loadMatchContext(userId)]);
  const matches = await selectMatchesForReport(userId, filters);
  if (!matches.length) throw badRequest('No internships match these report filters. Run a search or relax the filters.');
  const now = new Date();
  const st = prefs.stipend;
  const pdf = await buildReportPdf({
    candidateName: user?.name ?? 'Candidate',
    generatedAt: now,
    roles: prefs.roles,
    stipendRange: st.min || st.max ? `${st.currency} ${st.min.toLocaleString('en-US')} – ${st.max ? st.max.toLocaleString('en-US') : 'no maximum'} per month` : 'Any',
    workModes: prefs.workModes,
    locations: prefs.locations.map((l) => (l.city ? `${l.city}, ${l.country}` : l.country)).concat(prefs.remoteWorldwide ? ['Remote Worldwide'] : []),
    filtersDescription: describeFilters(filters),
    jobs: matches.map(toReportJob),
  });
  return storeReport(userId, pdf, 'pdf', filters, matches.length, now);
}

const csvCell = (v: unknown) => {
  let s = v === undefined || v === null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // prevent spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function generateCsvReport(userId: Types.ObjectId, filters: ReportFilters) {
  const matches = await selectMatchesForReport(userId, filters);
  if (!matches.length) throw badRequest('No internships match these filters.');
  const header = ['Match %', 'Title', 'Company', 'Stipend', 'Currency', 'Location', 'Countries', 'Work mode', 'Duration', 'Required skills', 'Matching skills', 'Missing skills', 'Experience', 'Sources', 'Posted', 'Deadline', 'Apply URL', 'Link status', 'Last checked'];
  const rows = matches.map((m) => {
    const r = toReportJob(m);
    const j = m.job as unknown as { countries?: string[] };
    return [r.score, r.title, r.company, r.stipendText, r.currency, r.location, (j.countries ?? []).join('; '), MODE_LABEL[r.workMode] ?? r.workMode, r.duration, r.requiredSkills.join('; '), r.matchingSkills.join('; '), r.missingSkills.join('; '), r.experience, r.sources.map((s) => s.name).join('; '), r.postedAt, r.deadline, r.applyUrl, r.verification.status, r.verification.lastCheckedAt];
  });
  const csv = '﻿' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  return storeReport(userId, Buffer.from(csv, 'utf8'), 'csv', filters, matches.length, new Date());
}

async function storeReport(userId: Types.ObjectId, data: Buffer, format: 'pdf' | 'csv', filters: ReportFilters, count: number, at: Date) {
  await fs.mkdir(reportsDir, { recursive: true });
  const storedName = `${crypto.randomUUID()}.${format}`;
  await fs.writeFile(path.join(reportsDir, storedName), data);
  const base = `Internship_Report_${at.toISOString().slice(0, 10)}`;
  const filename = await uniqueFilename(userId, base, format);
  const report = await PDFReport.create({ user: userId, filename, storedName, filters, jobCount: count, size: data.length, format });
  return report;
}

export function reportFilePath(storedName: string) {
  const safe = path.basename(storedName);
  return path.join(reportsDir, safe);
}
