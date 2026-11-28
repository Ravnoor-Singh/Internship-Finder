import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response } from 'express';
import { deleteFile, readFile, saveFile } from '../services/fileStore.js';
import { Resume } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest, notFound } from '../utils/errors.js';
import { extractResumeText } from '../services/resumeParser.js';
import { analyzeResume } from '../services/resumeAnalyzer.js';
import { aiEnabled, analyzeResumeWithAi } from '../services/aiResumeService.js';
import { canonicalSkill } from '../services/skills.js';
import { rescoreAllForUser } from '../services/searchService.js';
import { uniq } from '../utils/text.js';
import { runInBackground } from '../utils/background.js';

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
};

function view(r: Record<string, any> | null) {
  if (!r) return null;
  return {
    id: String(r._id),
    originalName: r.originalName,
    mimeType: r.mimeType,
    size: r.size,
    textLength: r.textLength,
    analysis: r.analysis,
    editedByUser: r.editedByUser,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function runAnalysis(text: string) {
  const base = analyzeResume(text);
  const ai = await analyzeResumeWithAi(text, base);
  return { ...(ai ?? base), analyzedAt: new Date() };
}

export async function uploadResume(req: Request, res: Response) {
  const u = currentUser(req);
  const file = req.file;
  if (!file) throw badRequest('Please choose a PDF, DOC or DOCX file.');
  const { kind, text } = await extractResumeText(file.buffer);
  const analysis = await runAnalysis(text);

  const storedName = `${crypto.randomUUID()}.${kind}`;
  await saveFile('resume', storedName, file.buffer, { user: u.oid, contentType: MIME[kind] });

  const previous = await Resume.findOne({ user: u.oid }).select('+storedName').lean();
  const doc = await Resume.findOneAndUpdate(
    { user: u.oid },
    {
      $set: {
        originalName: path.basename(file.originalname).slice(0, 255),
        storedName,
        mimeType: MIME[kind],
        size: file.size,
        extractedText: text,
        textLength: text.length,
        analysis,
        editedByUser: false,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  if (previous?.storedName && previous.storedName !== storedName) {
    await deleteFile('resume', previous.storedName);
  }
  runInBackground(rescoreAllForUser(u.oid), 'Rescoring after CV upload');
  res.status(201).json({ resume: view(doc), aiUsed: analysis.analyzedBy === 'ai', aiAvailable: aiEnabled() });
}

export async function getResume(req: Request, res: Response) {
  const doc = await Resume.findOne({ user: currentUser(req).oid }).lean();
  res.json({ resume: view(doc), aiAvailable: aiEnabled() });
}

export async function getResumeText(req: Request, res: Response) {
  const doc = await Resume.findOne({ user: currentUser(req).oid }).select('+extractedText').lean();
  if (!doc) throw notFound('No CV uploaded yet');
  res.json({ text: doc.extractedText });
}

export async function updateAnalysis(req: Request, res: Response) {
  const u = currentUser(req);
  const body = req.body as Record<string, any>;
  const existing = await Resume.findOne({ user: u.oid }).lean();
  if (!existing) throw notFound('Upload a CV first');
  const analysis = {
    ...existing.analysis,
    ...body,
    skills: uniq((body.skills as string[]).map(canonicalSkill).filter(Boolean)),
    projects: (body.projects as { name: string; description: string; technologies: string[] }[]).map((p) => ({
      ...p,
      technologies: uniq(p.technologies.map(canonicalSkill)),
    })),
  };
  const doc = await Resume.findOneAndUpdate({ user: u.oid }, { $set: { analysis, editedByUser: true } }, { returnDocument: 'after' }).lean();
  const rescored = await rescoreAllForUser(u.oid);
  res.json({ resume: view(doc), rescored });
}

export async function reanalyzeResume(req: Request, res: Response) {
  const u = currentUser(req);
  const doc = await Resume.findOne({ user: u.oid }).select('+extractedText').lean();
  if (!doc) throw notFound('Upload a CV first');
  const analysis = await runAnalysis(doc.extractedText);
  const updated = await Resume.findOneAndUpdate({ user: u.oid }, { $set: { analysis, editedByUser: false } }, { returnDocument: 'after' }).lean();
  await rescoreAllForUser(u.oid);
  res.json({ resume: view(updated), aiUsed: analysis.analyzedBy === 'ai' });
}

export async function downloadResume(req: Request, res: Response) {
  const doc = await Resume.findOne({ user: currentUser(req).oid }).select('+storedName').lean();
  if (!doc) throw notFound('No CV uploaded yet');
  const data = await readFile('resume', doc.storedName);
  if (!data) throw notFound('The CV file is missing. Please upload it again.');
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.originalName)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
}

export async function deleteResume(req: Request, res: Response) {
  const u = currentUser(req);
  const doc = await Resume.findOne({ user: u.oid }).select('+storedName').lean();
  if (!doc) throw notFound('No CV uploaded yet');
  await deleteFile('resume', doc.storedName);
  await Resume.deleteOne({ _id: doc._id });
  runInBackground(rescoreAllForUser(u.oid), 'Rescoring after CV deletion');
  res.json({ ok: true });
}
