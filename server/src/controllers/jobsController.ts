import type { Request, Response } from 'express';
import { Types, type PipelineStage } from 'mongoose';
import { Application, Job, JobMatch, SavedJob, SearchHistory } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import { getQuery } from '../middleware/validate.js';
import { badRequest, notFound } from '../utils/errors.js';
import { escapeRegex } from '../utils/text.js';
import { verifyJob } from '../services/linkVerifier.js';
import { extractFromUrl } from '../services/importService.js';
import { savePrivateImport } from '../services/jobStore.js';
import { scoreJobsForUser } from '../services/searchService.js';
import { loadMatchContext } from '../services/userContext.js';
import { parseLocation } from '../utils/geo.js';
import { looksLikeInternship, inferExperienceLevel } from '../utils/jobParse.js';
import { RELEVANT_THRESHOLD } from '../config/matching.js';
import { getAdapter, sourceName } from '../integrations/sources/index.js';

/** Display name for a source key; jobs saved from a source that was later removed say so. */
function sourceLabel(key: string): string {
  return getAdapter(key) ? sourceName(key) : `${sourceName(key)} (removed source)`;
}
import type { z } from 'zod';
import type { matchQuerySchema } from '../validators/schemas.js';

type MatchQuery = z.infer<typeof matchQuerySchema>;

/** A filter on job fields, rewritten for the joined `job` sub-document ({ workMode } -> { 'job.workMode' }). */
function prefixed(filter: Record<string, unknown>, prefix: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(filter).map(([k, v]) =>
      k === '$or' || k === '$and' ? [k, (v as Record<string, unknown>[]).map((f) => prefixed(f, prefix))] : [`${prefix}${k}`, v],
    ),
  );
}

/** Job fields the list views never use: left out of every lookup so lists stay small and fast. */
const LIST_JOB_PROJECTION = { description: 0, summary: 0, experienceText: 0, tags: 0 } as const;

export async function listMatches(req: Request, res: Response) {
  const u = currentUser(req);
  const q = getQuery<MatchQuery>(req);
  const match: Record<string, unknown> = { user: u.oid };
  if (q.view === 'excluded') match.excluded = true;
  else match.excluded = false;
  if (q.view === 'relevant') match.relevant = true;
  if (q.minScore !== undefined) match.score = { $gte: q.minScore };
  if (q.search) match.lastSearch = new Types.ObjectId(q.search);
  if (q.role) match.matchedRoles = q.role;
  if (q.minStipend !== undefined || q.maxStipend !== undefined) {
    match.stipendMonthly = { ...(q.minStipend !== undefined ? { $gte: q.minStipend } : {}), ...(q.maxStipend !== undefined ? { $lte: q.maxStipend } : {}) };
  }

  // Filters on the job itself (applied inside the lookup, on each job document).
  const jobFilter: Record<string, unknown> = {};
  if (q.modes.length) jobFilter.workMode = { $in: q.modes };
  const countryOr: Record<string, unknown>[] = [];
  if (q.countries.length) countryOr.push({ countries: { $in: q.countries } });
  if (q.worldwide === 'true') countryOr.push({ remoteScope: 'worldwide' });
  if (countryOr.length) jobFilter.$or = countryOr;
  if (q.sources.length) jobFilter['sources.source'] = { $in: q.sources };
  if (q.skills.length) jobFilter.skills = { $all: q.skills };
  if (q.internshipOnly === 'true') jobFilter.isInternship = true;
  if (q.paid === 'paid') {
    jobFilter['stipend.disclosed'] = true;
    jobFilter['stipend.unpaid'] = { $ne: true };
  }
  if (q.paid === 'unpaid') jobFilter['stipend.unpaid'] = true;
  if (q.postedWithinDays) jobFilter.postedAt = { $gte: new Date(Date.now() - q.postedWithinDays * 86400e3) };
  if (q.q) {
    const re = new RegExp(escapeRegex(q.q), 'i');
    jobFilter.$and = [{ $or: [{ title: re }, { company: re }, { skills: re }] }];
  }
  const lookupJob = { $lookup: { from: 'jobs', localField: 'job', foreignField: '_id', as: 'job' } };
  const dropJobFields = { $project: Object.fromEntries(Object.keys(LIST_JOB_PROJECTION).map((k) => [`job.${k}`, 0])) };

  let pipeline: PipelineStage[];
  if (!Object.keys(jobFilter).length) {
    // No job filters: sort and paginate on the match records (they carry copies of the sort
    // fields), then look up only the jobs on this page instead of every job the user has.
    const sort: Record<string, 1 | -1> =
      q.sort === 'stipend' ? { stipendMonthly: -1, score: -1 } : q.sort === 'recent' ? { postedAt: -1, score: -1 } : q.sort === 'company' ? { company: 1, score: -1 } : { score: -1, postedAt: -1 };
    pipeline = [
      { $match: match },
      { $sort: { ...sort, _id: 1 } },
      {
        $facet: {
          items: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }, lookupJob, { $unwind: '$job' }, { $project: { breakdown: 0, ...dropJobFields.$project } }],
          total: [{ $count: 'n' }],
        },
      },
    ];
  } else {
    const sort: Record<string, 1 | -1> =
      q.sort === 'stipend' ? { stipendSort: -1, score: -1 } : q.sort === 'recent' ? { 'job.postedAt': -1, score: -1 } : q.sort === 'company' ? { 'job.company': 1, score: -1 } : { score: -1, 'job.postedAt': -1 };
    pipeline = [
      { $match: match },
      { $project: { breakdown: 0 } },
      // $lookup + $unwind + $match on the joined job are merged into one stage by MongoDB;
      // the description is dropped straight after, so the sort below handles small documents.
      lookupJob,
      { $unwind: '$job' },
      { $match: prefixed(jobFilter, 'job.') },
      dropJobFields,
      { $addFields: { stipendSort: { $ifNull: ['$stipendMonthly', -1] } } },
      { $sort: { ...sort, _id: 1 } },
      { $facet: { items: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }, { $project: { stipendSort: 0 } }], total: [{ $count: 'n' }] } },
    ];
  }
  const [result] = await JobMatch.aggregate(pipeline);
  const items = result?.items ?? [];
  const total = result?.total?.[0]?.n ?? 0;
  const jobIds = items.map((i: { job: { _id: Types.ObjectId } }) => i.job._id);
  const [saved, apps] = await Promise.all([
    SavedJob.find({ user: u.oid, job: { $in: jobIds } }).select('job').lean(),
    Application.find({ user: u.oid, job: { $in: jobIds } }).select('job status').lean(),
  ]);
  const savedSet = new Set(saved.map((s) => String(s.job)));
  const appMap = new Map(apps.map((a) => [String(a.job), a.status]));
  res.json({
    items: items.map((i: { job: { _id: Types.ObjectId } }) => ({ ...i, saved: savedSet.has(String(i.job._id)), applicationStatus: appMap.get(String(i.job._id)) ?? null })),
    total,
    page: q.page,
    pages: Math.max(1, Math.ceil(total / q.limit)),
  });
}

export async function facets(req: Request, res: Response) {
  const u = currentUser(req);
  const [agg] = await JobMatch.aggregate([
    { $match: { user: u.oid, excluded: false } },
    { $project: { job: 1, matchedRoles: 1 } },
    { $lookup: { from: 'jobs', localField: 'job', foreignField: '_id', as: 'job' } },
    { $unwind: '$job' },
    { $project: { matchedRoles: 1, 'job.countries': 1, 'job.skills': 1, 'job.sources.source': 1, 'job.sources.sourceName': 1 } },
    {
      $facet: {
        countries: [{ $unwind: '$job.countries' }, { $group: { _id: '$job.countries', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 40 }],
        sources: [{ $unwind: '$job.sources' }, { $group: { _id: '$job.sources.source', name: { $first: '$job.sources.sourceName' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }],
        skills: [{ $unwind: '$job.skills' }, { $group: { _id: '$job.skills', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 40 }],
        roles: [{ $unwind: '$matchedRoles' }, { $group: { _id: '$matchedRoles', n: { $sum: 1 } } }, { $sort: { n: -1 } }],
      },
    },
  ]);
  res.json({
    countries: (agg?.countries ?? []).map((c: { _id: string; n: number }) => ({ value: c._id, count: c.n })),
    sources: (agg?.sources ?? []).map((c: { _id: string; name: string; n: number }) => ({ value: c._id, label: sourceLabel(c._id), count: c.n })),
    skills: (agg?.skills ?? []).map((c: { _id: string; n: number }) => ({ value: c._id, count: c.n })),
    roles: (agg?.roles ?? []).map((c: { _id: string; n: number }) => ({ value: c._id, count: c.n })),
  });
}

export async function dashboard(req: Request, res: Response) {
  const u = currentUser(req);
  const totalsQuery = JobMatch.aggregate([
    { $match: { user: u.oid } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        relevant: { $sum: { $cond: [{ $and: ['$relevant', { $not: ['$excluded'] }] }, 1, 0] } },
        excluded: { $sum: { $cond: ['$excluded', 1, 0] } },
        avgRelevant: { $avg: { $cond: ['$relevant', '$score', null] } },
        b90: { $sum: { $cond: [{ $gte: ['$score', 90] }, 1, 0] } },
        b75: { $sum: { $cond: [{ $and: [{ $gte: ['$score', 75] }, { $lt: ['$score', 90] }] }, 1, 0] } },
        b60: { $sum: { $cond: [{ $and: [{ $gte: ['$score', 60] }, { $lt: ['$score', 75] }] }, 1, 0] } },
        b40: { $sum: { $cond: [{ $and: [{ $gte: ['$score', 40] }, { $lt: ['$score', 60] }] }, 1, 0] } },
        b0: { $sum: { $cond: [{ $lt: ['$score', 40] }, 1, 0] } },
      },
    },
  ]);
  const now = new Date();
  const soon = new Date(now.getTime() + 14 * 86400e3);
  const [[totals], [breakdown], missing, top, recentSearches, shortlisted, appsByStatus, searches, upcoming] = await Promise.all([
    totalsQuery,
    // Sources and work modes of relevant roles: one lookup (only the two fields needed) for both.
    JobMatch.aggregate([
      { $match: { user: u.oid, relevant: true, excluded: false } },
      { $project: { job: 1 } },
      { $lookup: { from: 'jobs', localField: 'job', foreignField: '_id', as: 'job' } },
      { $unwind: '$job' },
      { $project: { 'job.workMode': 1, 'job.sources.source': 1, 'job.sources.sourceName': 1 } },
      {
        $facet: {
          bySource: [{ $unwind: '$job.sources' }, { $group: { _id: '$job.sources.source', name: { $first: '$job.sources.sourceName' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }],
          byMode: [{ $group: { _id: '$job.workMode', n: { $sum: 1 } } }],
        },
      },
    ]),
    JobMatch.aggregate([
      { $match: { user: u.oid, relevant: true, excluded: false } },
      { $unwind: '$missingSkills' },
      { $group: { _id: '$missingSkills', n: { $sum: 1 } } },
      { $sort: { n: -1 } },
      { $limit: 8 },
    ]),
    JobMatch.find({ user: u.oid, relevant: true, excluded: false }).sort({ score: -1, postedAt: -1 }).limit(5).select('-breakdown -issues').populate('job', 'title company companyLogo workMode location stipend applyUrl postedAt isInternship').lean(),
    SearchHistory.find({ user: u.oid }).sort({ createdAt: -1 }).limit(3).select('status trigger roles totals startedAt finishedAt createdAt sources.status').lean(),
    SavedJob.countDocuments({ user: u.oid }),
    Application.aggregate([{ $match: { user: u.oid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    SearchHistory.countDocuments({ user: u.oid }),
    // What needs attention next: interviews and follow-ups in the next two weeks (or overdue follow-ups).
    Application.find({
      user: u.oid,
      status: { $nin: ['rejected', 'not_interested', 'offer_received'] },
      $or: [{ interviewAt: { $gte: new Date(now.getTime() - 86400e3), $lte: soon } }, { followUpAt: { $lte: soon } }],
    })
      .sort({ interviewAt: 1, followUpAt: 1 })
      .limit(5)
      .select('job status interviewAt followUpAt')
      .populate('job', 'title company companyLogo')
      .lean(),
  ]);
  const lastSearch = recentSearches[0] ?? null;
  const bySource: { _id: string; name: string; n: number }[] = breakdown?.bySource ?? [];
  const byMode: { _id: string; n: number }[] = breakdown?.byMode ?? [];
  const t = totals ?? { total: 0, relevant: 0, excluded: 0, avgRelevant: null, b90: 0, b75: 0, b60: 0, b40: 0, b0: 0 };
  res.json({
    totals: {
      discovered: t.total,
      relevant: t.relevant,
      excluded: t.excluded,
      averageRelevantScore: t.avgRelevant ? Math.round(t.avgRelevant) : null,
      shortlisted,
      searches,
      sourcesSearched: lastSearch ? lastSearch.sources.filter((s) => s.status === 'ok').length : 0,
      lastSearchAt: lastSearch?.finishedAt ?? lastSearch?.createdAt ?? null,
      lastSearchStatus: lastSearch?.status ?? null,
      lastSearchId: lastSearch?._id ?? null,
      relevantThreshold: RELEVANT_THRESHOLD,
    },
    scoreBuckets: [
      { label: '90–100', count: t.b90 },
      { label: '75–89', count: t.b75 },
      { label: '60–74', count: t.b60 },
      { label: '40–59', count: t.b40 },
      { label: '0–39', count: t.b0 },
    ],
    bySource: bySource.map((s) => ({ key: s._id, name: sourceLabel(String(s._id)), count: s.n })),
    byWorkMode: byMode.map((m) => ({ mode: m._id, count: m.n })),
    topMissingSkills: missing.map((m) => ({ skill: m._id, count: m.n })),
    topMatches: top,
    applications: Object.fromEntries(appsByStatus.map((a) => [a._id, a.n])),
    recentSearches: recentSearches.map((r) => ({ _id: r._id, status: r.status, trigger: r.trigger, roles: r.roles, totals: r.totals, startedAt: r.startedAt ?? r.createdAt, finishedAt: r.finishedAt })),
    upcoming: upcoming.filter((a) => a.job),
  });
}

async function assertAccess(userId: Types.ObjectId, jobId: string) {
  const [m, s, a, imported] = await Promise.all([
    JobMatch.exists({ user: userId, job: jobId }),
    SavedJob.exists({ user: userId, job: jobId }),
    Application.exists({ user: userId, job: jobId }),
    Job.exists({ _id: jobId, importedBy: userId }),
  ]);
  if (!m && !s && !a && !imported) throw notFound('Job not found');
}

export async function getJob(req: Request, res: Response) {
  const u = currentUser(req);
  const id = String(req.params.id);
  await assertAccess(u.oid, id);
  const [job, match, saved, application] = await Promise.all([
    Job.findById(id).lean(),
    JobMatch.findOne({ user: u.oid, job: id }).lean(),
    SavedJob.findOne({ user: u.oid, job: id }).lean(),
    Application.findOne({ user: u.oid, job: id }).lean(),
  ]);
  if (!job) throw notFound('Job not found');
  res.json({ job, match, saved: Boolean(saved), savedNote: saved?.note ?? '', application });
}

export async function setExcluded(req: Request, res: Response) {
  const u = currentUser(req);
  const excluded = req.method === 'POST';
  const r = await JobMatch.findOneAndUpdate({ user: u.oid, job: req.params.jobId }, { $set: { excluded } }, { returnDocument: 'after' }).lean();
  if (!r) throw notFound('Job not found');
  res.json({ ok: true, excluded });
}

export async function verifyLink(req: Request, res: Response) {
  const u = currentUser(req);
  const id = String(req.params.id);
  await assertAccess(u.oid, id);
  const job = await Job.findById(id);
  if (!job) throw notFound('Job not found');
  const updated = await verifyJob(job, true);
  res.json({ verification: updated.verification });
}

export async function importPreview(req: Request, res: Response) {
  const preview = await extractFromUrl((req.body as { url: string }).url);
  res.json({ preview });
}

export async function importSave(req: Request, res: Response) {
  const u = currentUser(req);
  const b = req.body as Record<string, any>;
  const geo = parseLocation(b.location);
  const isIntern = looksLikeInternship(b.title, b.employmentType);
  const hasPay = Boolean(b.stipendCurrency && (b.stipendMin || b.stipendMax));
  const result = await savePrivateImport(
    {
      externalId: b.url,
      title: b.title,
      company: b.company,
      description: b.description,
      location: b.location,
      countries: geo.countries,
      workMode: b.workMode,
      remoteScope: b.workMode === 'remote' ? (geo.worldwide ? 'worldwide' : geo.countries.length ? 'restricted' : 'unknown') : 'unknown',
      remoteRegions: geo.regions,
      employmentType: isIntern ? 'internship' : b.employmentType,
      isInternship: isIntern || b.employmentType === 'internship',
      experienceLevel: isIntern || b.employmentType === 'internship' ? 'internship' : inferExperienceLevel(b.title, b.description),
      duration: b.duration,
      stipend: b.unpaid
        ? { period: 'unknown', disclosed: true, unpaid: true }
        : hasPay
          ? { min: b.stipendMin ?? b.stipendMax, max: b.stipendMax ?? b.stipendMin, currency: b.stipendCurrency, period: b.stipendPeriod, disclosed: true, unpaid: false }
          : { period: 'unknown', disclosed: false, unpaid: false },
      postedAt: b.postedAt ? new Date(b.postedAt) : undefined,
      deadline: b.deadline ? new Date(b.deadline) : undefined,
      applyUrl: b.url,
      sourceUrl: b.url,
      tags: [],
    },
    u.oid,
  ).catch((err: Error & { statusCode?: number }) => {
    if (err.statusCode === 400) throw badRequest(`This link cannot be used: ${err.message}.`);
    throw err;
  });
  if (!result) throw badRequest('Title and company are required.');
  const { profile, prefs } = await loadMatchContext(u.oid);
  await scoreJobsForUser(u.oid, [String(result.job._id)], profile, prefs);
  if (b.save) await SavedJob.updateOne({ user: u.oid, job: result.job._id }, { $setOnInsert: { user: u.oid, job: result.job._id } }, { upsert: true });
  res.status(201).json({ jobId: result.job._id, created: result.created });
}
