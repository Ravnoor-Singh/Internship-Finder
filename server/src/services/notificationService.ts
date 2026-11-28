import type { Types } from 'mongoose';
import { Notification, User } from '../models/index.js';
import { env } from '../config/env.js';
import { sendMail } from './mailer.js';

export interface NotifyInput {
  type: 'new_matches' | 'search_completed' | 'search_failed' | 'reminder' | 'system';
  title: string;
  body?: string;
  link?: string;
}

export async function notify(userId: Types.ObjectId | string, n: NotifyInput, opts: { emailEligible?: boolean } = {}) {
  const user = await User.findById(userId).select('email name notificationSettings').lean();
  if (!user) return;
  if (user.notificationSettings?.inApp !== false) {
    await Notification.create({ user: userId, ...n });
  }
  if (opts.emailEligible !== false && user.notificationSettings?.email && n.type !== 'search_completed') {
    const link = n.link ? `\n\nOpen: ${env.CLIENT_URL}${n.link}` : '';
    await sendMail(user.email, n.title, `Hi ${user.name},\n\n${n.body ?? ''}${link}\n\n— Internship Finder`);
  }
}
