import type { Request, Response } from 'express';
import type { Types } from 'mongoose';
import type { ApplicationStatus } from '../models/index.js';
import { Application, Job, JobMatch, SavedJob } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import { notFound } from '../utils/errors.js';

async function scoresFor(userId: Types.ObjectId, jobIds: Types.ObjectId[]) {
  const ms = await JobMatch.find({ user: userId, job: { $in: jobIds } }).select('job score matchingSkills missingSkills relevant').lean();
  return new Map(ms.map((m) => [String(m.job), m]));
}

/* ---------- Saved (shortlist) ---------- */

export async function listSaved(req: Request, res: Response) {
  const u = currentUser(req);
  const saved = await SavedJob.find({ user: u.oid }).sort({ createdAt: -1 }).populate('job', '-description').lean();
  const live = saved.filter((s) => s.job);
  const jobIds = live.map((s) => (s.job as unknown as { _id: Types.ObjectId })._id);
  const [scores, apps] = await Promise.all([scoresFor(u.oid, jobIds), Application.find({ user: u.oid, job: { $in: jobIds } }).select('job status').lean()]);
  const appMap = new Map(apps.map((a) => [String(a.job), a.status]));
  res.json({
    items: live.map((s) => {
      const id = String((s.job as unknown as { _id: Types.ObjectId })._id);
      return { ...s, match: scores.get(id) ?? null, applicationStatus: appMap.get(id) ?? null };
    }),
  });
}

export async function saveJob(req: Request, res: Response) {
  const u = currentUser(req);
  const jobId = req.params.jobId;
  const visible = (await JobMatch.exists({ user: u.oid, job: jobId })) || (await Job.exists({ _id: jobId, importedBy: u.oid }));
  if (!visible) throw notFound('Job not found');
  await SavedJob.updateOne({ user: u.oid, job: jobId }, { $setOnInsert: { user: u.oid, job: jobId }, ...(req.body?.note !== undefined ? { $set: { note: req.body.note } } : {}) }, { upsert: true });
  res.status(201).json({ ok: true, saved: true });
}

export async function unsaveJob(req: Request, res: Response) {
  const u = currentUser(req);
  await SavedJob.deleteOne({ user: u.oid, job: req.params.jobId });
  res.json({ ok: true, saved: false });
}

/* ---------- Applications ---------- */

export async function listApplications(req: Request, res: Response) {
  const u = currentUser(req);
  const apps = await Application.find({ user: u.oid }).sort({ updatedAt: -1 }).populate('job', 'title company companyLogo location workMode applyUrl stipend deadline verification').lean();
  const live = apps.filter((a) => a.job);
  const scores = await scoresFor(u.oid, live.map((a) => (a.job as unknown as { _id: Types.ObjectId })._id));
  res.json({ items: live.map((a) => ({ ...a, match: scores.get(String((a.job as unknown as { _id: Types.ObjectId })._id)) ?? null })) });
}

export async function createApplication(req: Request, res: Response) {
  const u = currentUser(req);
  const { jobId, status, notes } = req.body as { jobId: string; status: ApplicationStatus; notes: string };
  const visible =
    (await JobMatch.exists({ user: u.oid, job: jobId })) ||
    (await SavedJob.exists({ user: u.oid, job: jobId })) ||
    (await Job.exists({ _id: jobId, importedBy: u.oid }));
  if (!visible) throw notFound('Job not found');
  const existing = await Application.findOne({ user: u.oid, job: jobId });
  if (existing) {
    if (existing.status !== status) {
      existing.status = status;
      existing.history.push({ status, at: new Date() });
      if (status === 'applied' && !existing.appliedAt) existing.appliedAt = new Date();
    }
    if (notes) existing.notes = notes;
    await existing.save();
    return res.json({ application: existing.toObject() });
  }
  const app = await Application.create({
    user: u.oid,
    job: jobId,
    status,
    notes,
    appliedAt: status === 'applied' ? new Date() : undefined,
    history: [{ status, at: new Date() }],
  });
  res.status(201).json({ application: app.toObject() });
}

const toDate = (v: unknown) => (v === '' || v === null ? null : v === undefined ? undefined : new Date(String(v)));

export async function updateApplication(req: Request, res: Response) {
  const u = currentUser(req);
  const app = await Application.findOne({ _id: req.params.id, user: u.oid });
  if (!app) throw notFound('Application not found');
  const b = req.body as Record<string, unknown>;
  if (b.status && b.status !== app.status) {
    app.status = b.status as never;
    app.history.push({ status: String(b.status), at: new Date() });
    if (b.status === 'applied' && !app.appliedAt && b.appliedAt === undefined) app.appliedAt = new Date();
  }
  if (b.notes !== undefined) app.notes = String(b.notes);
  for (const k of ['appliedAt', 'interviewAt', 'followUpAt'] as const) {
    const d = toDate(b[k]);
    if (d !== undefined) {
      app.set(k, d);
      if (k === 'followUpAt') app.set('reminderSentAt', undefined);
    }
  }
  await app.save();
  res.json({ application: app.toObject() });
}

export async function deleteApplication(req: Request, res: Response) {
  const u = currentUser(req);
  const r = await Application.deleteOne({ _id: req.params.id, user: u.oid });
  if (!r.deletedCount) throw notFound('Application not found');
  res.json({ ok: true });
}
