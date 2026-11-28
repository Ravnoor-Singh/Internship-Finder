import cron from 'node-cron';
import { Application, UserPreferences } from '../models/index.js';
import { logger } from '../utils/logger.js';
import { isSearchRunning, startSearch } from './searchService.js';
import { notify } from './notificationService.js';

/** Next run time for a daily/weekly schedule (server local time). */
export function computeNextRun(s: { frequency: 'daily' | 'weekly'; hour: number; dayOfWeek: number }, from = new Date()): Date {
  const next = new Date(from);
  next.setMinutes(0, 0, 0);
  next.setHours(s.hour);
  if (s.frequency === 'daily') {
    if (next <= from) next.setDate(next.getDate() + 1);
  } else {
    let add = (s.dayOfWeek - next.getDay() + 7) % 7;
    if (add === 0 && next <= from) add = 7;
    next.setDate(next.getDate() + add);
  }
  return next;
}

export async function runDueSearches(now = new Date()) {
  const due = await UserPreferences.find({ 'schedule.enabled': true, 'schedule.nextRunAt': { $lte: now } }).limit(20);
  for (const p of due) {
    const s = p.schedule!;
    p.set('schedule.lastRunAt', now);
    p.set('schedule.nextRunAt', computeNextRun({ frequency: s.frequency as 'daily' | 'weekly', hour: s.hour, dayOfWeek: s.dayOfWeek }, now));
    await p.save();
    if (isSearchRunning(String(p.user))) continue;
    try {
      await startSearch(p.user, { trigger: 'scheduled' });
      logger.info(`Scheduled search started for user ${p.user}`);
    } catch (err) {
      logger.warn(`Scheduled search skipped for user ${p.user}: ${(err as Error).message}`);
    }
  }
}

export async function sendFollowUpReminders(now = new Date()) {
  const due = await Application.find({ followUpAt: { $lte: now }, reminderSentAt: { $exists: false } })
    .populate('job', 'title company')
    .limit(100);
  for (const a of due) {
    const job = a.job as unknown as { title?: string; company?: string } | null;
    await notify(a.user, {
      type: 'reminder',
      title: `Follow up: ${job?.title ?? 'internship application'}`,
      body: `You planned to follow up on your application to ${job?.company ?? 'this company'}.`,
      link: '/applications',
    });
    a.reminderSentAt = now;
    await a.save();
  }
}

let started = false;
export function startScheduler() {
  if (started) return;
  started = true;
  cron.schedule('*/10 * * * *', () => {
    runDueSearches().catch((e) => logger.error('Scheduler error', e));
    sendFollowUpReminders().catch((e) => logger.error('Reminder error', e));
  });
  logger.info('Scheduler started (checks every 10 minutes)');
}
