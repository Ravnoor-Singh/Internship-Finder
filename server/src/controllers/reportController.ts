import type { Request, Response } from 'express';
import { Notification, PDFReport } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import { notFound } from '../utils/errors.js';
import { generateCsvReport, generatePdfReport, type ReportFilters } from '../services/reportService.js';
import { deleteFile, readFile } from '../services/fileStore.js';

export async function createReport(req: Request, res: Response) {
  const u = currentUser(req);
  const { format, ...filters } = req.body as ReportFilters & { format: 'pdf' | 'csv' };
  const report = format === 'csv' ? await generateCsvReport(u.oid, filters) : await generatePdfReport(u.oid, filters);
  const { storedName: _omit, ...pub } = report.toObject();
  void _omit;
  res.status(201).json({ report: pub });
}

export async function listReports(req: Request, res: Response) {
  const items = await PDFReport.find({ user: currentUser(req).oid }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ items });
}

export async function downloadReport(req: Request, res: Response) {
  const r = await PDFReport.findOne({ _id: req.params.id, user: currentUser(req).oid }).select('+storedName').lean();
  if (!r) throw notFound('Report not found');
  const data = await readFile('report', r.storedName);
  if (!data) throw notFound('Report file is missing. Please generate it again.');
  res.setHeader('Content-Type', r.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf');
  const disposition = req.query.inline === '1' && r.format === 'pdf' ? 'inline' : 'attachment';
  res.setHeader('Content-Disposition', `${disposition}; filename="${r.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
}

export async function deleteReport(req: Request, res: Response) {
  const r = await PDFReport.findOne({ _id: req.params.id, user: currentUser(req).oid }).select('+storedName').lean();
  if (!r) throw notFound('Report not found');
  await deleteFile('report', r.storedName);
  await PDFReport.deleteOne({ _id: r._id });
  res.json({ ok: true });
}

/* ---------- Notifications ---------- */

export async function listNotifications(req: Request, res: Response) {
  const u = currentUser(req);
  const [items, unread] = await Promise.all([
    Notification.find({ user: u.oid }).sort({ createdAt: -1 }).limit(40).lean(),
    Notification.countDocuments({ user: u.oid, read: false }),
  ]);
  res.json({ items, unread });
}

export async function markNotificationRead(req: Request, res: Response) {
  await Notification.updateOne({ _id: req.params.id, user: currentUser(req).oid }, { $set: { read: true } });
  res.json({ ok: true });
}

export async function markAllRead(req: Request, res: Response) {
  await Notification.updateMany({ user: currentUser(req).oid, read: false }, { $set: { read: true } });
  res.json({ ok: true });
}
