import crypto from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { requireDatabase } from '../middleware/error.js';
import { env } from '../config/env.js';
import { runDueSearches, sendFollowUpReminders } from '../services/scheduler.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authLimiter, loginAccountLimiter, searchLimiter } from '../middleware/security.js';
import { resumeUpload } from '../middleware/upload.js';
import * as auth from '../controllers/authController.js';
import * as resume from '../controllers/resumeController.js';
import * as prefs from '../controllers/preferencesController.js';
import * as search from '../controllers/searchController.js';
import * as jobs from '../controllers/jobsController.js';
import * as tracking from '../controllers/trackingController.js';
import * as reports from '../controllers/reportController.js';
import * as s from '../validators/schemas.js';
import { getAdapter } from '../integrations/sources/index.js';
import { fxInfo } from '../services/fxService.js';
import { aiEnabled } from '../services/aiResumeService.js';
import { mailConfigured } from '../services/mailer.js';

export const api = Router();

api.get('/health', async (_req, res) => {
  const db = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  // One database round trip: shows whether the server runs in a region close to the database.
  const t0 = performance.now();
  const dbPingMs = await mongoose.connection.db?.command({ ping: 1 }, { timeoutMS: 2000 }).then(() => Math.round(performance.now() - t0), () => undefined);
  res.status(db === 'connected' ? 200 : 503).json({ ok: db === 'connected', time: new Date().toISOString(), db, dbPingMs, ai: aiEnabled(), email: mailConfigured(), fx: fxInfo(), maxUploadMb: env.MAX_UPLOAD_MB });
});

/** Constant-time comparison, so the response time does not reveal how much of a secret matched. */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* Scheduled searches and reminders, called by Vercel Cron (or any scheduler) with the CRON_SECRET. */
api.get('/cron/scheduled-searches', async (req, res) => {
  if (!env.CRON_SECRET) return res.status(503).json({ message: 'Scheduled searches are not configured (CRON_SECRET is not set).', code: 'CRON_DISABLED' });
  if (!sameSecret(req.headers.authorization ?? '', `Bearer ${env.CRON_SECRET}`)) return res.status(401).json({ message: 'Unauthorized', code: 'UNAUTHORIZED' });
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ message: 'Database not connected', code: 'DB_UNAVAILABLE' });
  await runDueSearches();
  await sendFollowUpReminders();
  res.json({ ok: true });
});

/* Every other route needs the database. */
api.use(requireDatabase);

/* Auth (public) */
const authR = Router();
authR.post('/register', authLimiter, validate(s.registerSchema), auth.register);
authR.post('/login', authLimiter, loginAccountLimiter, validate(s.loginSchema), auth.login);
authR.post('/logout', auth.logout);
authR.post('/forgot-password', authLimiter, validate(s.forgotSchema), auth.forgotPassword);
authR.post('/reset-password', authLimiter, validate(s.resetSchema), auth.resetPassword);
authR.get('/me', requireAuth, auth.me);
authR.post('/logout-all', requireAuth, auth.logoutAll);

api.use('/auth', authR);

/* Everything below requires a session */
api.use(requireAuth);

api.patch('/account', validate(s.profileSchema), auth.updateProfile);
api.post('/account/password', authLimiter, validate(s.changePasswordSchema), auth.changePassword);
api.delete('/account', authLimiter, validate(s.deleteAccountSchema), auth.deleteAccount);

api.get('/resume', resume.getResume);
api.post('/resume', resumeUpload, resume.uploadResume);
api.get('/resume/text', resume.getResumeText);
api.get('/resume/file', resume.downloadResume);
api.put('/resume/analysis', validate(s.analysisSchema), resume.updateAnalysis);
api.post('/resume/reanalyze', resume.reanalyzeResume);
api.delete('/resume', resume.deleteResume);

api.get('/preferences', prefs.getPreferences);
api.put('/preferences', validate(s.preferencesSchema), prefs.savePreferences);

api.get('/sources', search.listSources);
api.post('/sources/test', searchLimiter, search.testAllSources);
// A link-only site's policy check sends no request, so it does not use up the hourly searches.
api.post('/sources/:key/test', validate(s.sourceKeyParam, 'params'), (req, res, next) => (getAdapter(String(req.params.key))?.mode === 'external' ? next() : searchLimiter(req, res, next)), search.testSourceConnection);
api.post('/searches', searchLimiter, validate(s.startSearchSchema), search.createSearch);
api.get('/searches', search.listSearches);
api.get('/searches/:id', validate(s.idParam, 'params'), search.getSearch);
api.delete('/searches/:id', validate(s.idParam, 'params'), search.deleteSearch);

api.get('/dashboard', jobs.dashboard);
api.get('/matches', validate(s.matchQuerySchema, 'query'), jobs.listMatches);
api.get('/matches/facets', jobs.facets);
api.post('/matches/:jobId/exclude', validate(s.jobIdParam, 'params'), jobs.setExcluded);
api.delete('/matches/:jobId/exclude', validate(s.jobIdParam, 'params'), jobs.setExcluded);

api.post('/jobs/import/preview', searchLimiter, validate(s.importPreviewSchema), jobs.importPreview);
api.post('/jobs/import', validate(s.importSaveSchema), jobs.importSave);
api.get('/jobs/:id', validate(s.idParam, 'params'), jobs.getJob);
api.post('/jobs/:id/verify', searchLimiter, validate(s.idParam, 'params'), jobs.verifyLink);

api.get('/saved', tracking.listSaved);
api.post('/saved/:jobId', validate(s.jobIdParam, 'params'), tracking.saveJob);
api.delete('/saved/:jobId', validate(s.jobIdParam, 'params'), tracking.unsaveJob);

api.get('/applications', tracking.listApplications);
api.post('/applications', validate(s.applicationCreateSchema), tracking.createApplication);
api.patch('/applications/:id', validate(s.idParam, 'params'), validate(s.applicationUpdateSchema), tracking.updateApplication);
api.delete('/applications/:id', validate(s.idParam, 'params'), tracking.deleteApplication);

api.get('/reports', reports.listReports);
api.post('/reports', validate(s.reportSchema), reports.createReport);
api.get('/reports/:id/download', validate(s.idParam, 'params'), reports.downloadReport);
api.delete('/reports/:id', validate(s.idParam, 'params'), reports.deleteReport);

api.get('/notifications', reports.listNotifications);
api.post('/notifications/read-all', reports.markAllRead);
api.patch('/notifications/:id/read', validate(s.idParam, 'params'), reports.markNotificationRead);
