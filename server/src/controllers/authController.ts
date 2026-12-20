import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { env, isProd } from '../config/env.js';
import { runInBackground } from '../utils/background.js';
import {
  Application,
  JobMatch,
  Notification,
  PDFReport,
  Resume,
  SavedJob,
  SearchHistory,
  User,
  UserPreferences,
} from '../models/index.js';
import { clearAuthCookie, currentUser, setAuthCookie, signToken } from '../middleware/auth.js';
import { badRequest, conflict, unauthorized } from '../utils/errors.js';
import { sendMail } from '../services/mailer.js';
import { deleteAllFilesOfUser, deleteFile } from '../services/fileStore.js';
import { removeImportsOf } from '../services/jobStore.js';
import { logger } from '../utils/logger.js';

const BCRYPT_ROUNDS = 12;
// Equalises timing for unknown emails so login does not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', 10);

function publicUser(u: { _id: unknown; name: string; email: string; notificationSettings?: unknown; createdAt?: Date }) {
  return { id: String(u._id), name: u.name, email: u.email, notificationSettings: u.notificationSettings, createdAt: u.createdAt };
}

export async function register(req: Request, res: Response) {
  const { name, email, password } = req.body as { name: string; email: string; password: string };
  if (await User.exists({ email })) throw conflict('An account with this email already exists. Try logging in.');
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  let user;
  try {
    user = await User.create({ name, email, passwordHash, lastLoginAt: new Date() });
  } catch (err) {
    // Two sign-ups with the same email at once: the unique index catches the second one.
    if ((err as { code?: number }).code === 11000) throw conflict('An account with this email already exists. Try logging in.');
    throw err;
  }
  await UserPreferences.create({ user: user._id });
  setAuthCookie(res, signToken(String(user._id), user.tokenVersion));
  res.status(201).json({ user: publicUser(user) });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body as { email: string; password: string };
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Email or password is incorrect.');
  user.lastLoginAt = new Date();
  await user.save();
  setAuthCookie(res, signToken(String(user._id), user.tokenVersion));
  res.json({ user: publicUser(user) });
}

export async function logout(_req: Request, res: Response) {
  clearAuthCookie(res);
  res.json({ ok: true });
}

export async function logoutAll(req: Request, res: Response) {
  await User.updateOne({ _id: currentUser(req).oid }, { $inc: { tokenVersion: 1 } });
  clearAuthCookie(res);
  res.json({ ok: true });
}

export async function me(req: Request, res: Response) {
  const u = currentUser(req);
  const [user, resume, prefs, matches] = await Promise.all([
    User.findById(u.oid).lean(),
    Resume.exists({ user: u.oid }),
    UserPreferences.findOne({ user: u.oid }).select('roles').lean(),
    JobMatch.countDocuments({ user: u.oid }),
  ]);
  if (!user) throw unauthorized();
  res.json({
    user: publicUser(user),
    onboarding: { hasResume: Boolean(resume), hasRoles: Boolean(prefs?.roles?.length), hasSearched: matches > 0 },
  });
}

export async function forgotPassword(req: Request, res: Response) {
  const { email } = req.body as { email: string };
  const user = await User.findOne({ email });
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    user.resetPasswordTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    user.resetPasswordExpires = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();
    const link = `${env.CLIENT_URL}/reset-password?token=${token}`;
    // Sent after the response, so a known email does not answer more slowly than an unknown one.
    runInBackground(
      sendMail(
        user.email,
        'Reset your Internship Finder password',
        `Hi ${user.name},\n\nUse this link to set a new password. It expires in 30 minutes:\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
      ).then((sent) => {
        // The link is a live credential: only a local development server may print it.
        if (!sent && !isProd) logger.info(`Password reset link for ${user.email}: ${link}`);
      }),
      'Password reset email',
    );
  }
  // Same response whether or not the email exists.
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.' });
}

export async function resetPassword(req: Request, res: Response) {
  const { token, password } = req.body as { token: string; password: string };
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({ resetPasswordTokenHash: hash, resetPasswordExpires: { $gt: new Date() } }).select(
    '+resetPasswordTokenHash +resetPasswordExpires',
  );
  if (!user) throw badRequest('This reset link is invalid or has expired. Please request a new one.');
  user.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  user.resetPasswordTokenHash = undefined;
  user.resetPasswordExpires = undefined;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  setAuthCookie(res, signToken(String(user._id), user.tokenVersion));
  res.json({ ok: true, user: publicUser(user) });
}

export async function updateProfile(req: Request, res: Response) {
  const u = currentUser(req);
  const body = req.body as { name?: string; notificationSettings?: { inApp?: boolean; email?: boolean } };
  const set: Record<string, unknown> = {};
  if (body.name) set.name = body.name;
  if (body.notificationSettings?.inApp !== undefined) set['notificationSettings.inApp'] = body.notificationSettings.inApp;
  if (body.notificationSettings?.email !== undefined) set['notificationSettings.email'] = body.notificationSettings.email;
  const user = await User.findByIdAndUpdate(u.oid, { $set: set }, { returnDocument: 'after' }).lean();
  res.json({ user: user && publicUser(user) });
}

export async function changePassword(req: Request, res: Response) {
  const u = currentUser(req);
  const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
  const user = await User.findById(u.oid).select('+passwordHash');
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect.');
  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.tokenVersion = (user.tokenVersion ?? 0) + 1; // sign out other devices
  await user.save();
  setAuthCookie(res, signToken(String(user._id), user.tokenVersion));
  res.json({ ok: true });
}

export async function deleteAccount(req: Request, res: Response) {
  const u = currentUser(req);
  const { password } = req.body as { password: string };
  const user = await User.findById(u.oid).select('+passwordHash');
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw badRequest('Password is incorrect.');

  const resume = await Resume.findOne({ user: u.oid }).select('+storedName').lean();
  if (resume?.storedName) await deleteFile('resume', resume.storedName);
  const reports = await PDFReport.find({ user: u.oid }).select('+storedName').lean();
  for (const r of reports) await deleteFile('report', r.storedName);
  await deleteAllFilesOfUser(u.oid);
  await removeImportsOf(u.oid, async (job) =>
    Boolean(
      (await JobMatch.exists({ job, user: { $ne: u.oid } })) ||
        (await SavedJob.exists({ job, user: { $ne: u.oid } })) ||
        (await Application.exists({ job, user: { $ne: u.oid } })),
    ),
  );

  await Promise.all([
    Resume.deleteMany({ user: u.oid }),
    UserPreferences.deleteMany({ user: u.oid }),
    JobMatch.deleteMany({ user: u.oid }),
    SavedJob.deleteMany({ user: u.oid }),
    Application.deleteMany({ user: u.oid }),
    SearchHistory.deleteMany({ user: u.oid }),
    PDFReport.deleteMany({ user: u.oid }),
    Notification.deleteMany({ user: u.oid }),
  ]);
  await User.deleteOne({ _id: u.oid });
  clearAuthCookie(res);
  res.json({ ok: true });
}
