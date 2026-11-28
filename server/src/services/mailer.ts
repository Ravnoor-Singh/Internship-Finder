import nodemailer from 'nodemailer';
import { env, isTest } from '../config/env.js';
import { logger } from '../utils/logger.js';

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export function mailConfigured() {
  return Boolean(env.SMTP_HOST);
}

/** Sends an email when SMTP is configured; otherwise logs it to the server console (development). */
export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  if (!mailConfigured()) {
    if (!isTest) logger.info(`[email not configured] To: ${to}\nSubject: ${subject}\n${text}`);
    return false;
  }
  transport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  try {
    await transport.sendMail({ from: env.MAIL_FROM, to, subject, text });
    return true;
  } catch (err) {
    logger.warn('Email send failed:', (err as Error).message);
    return false;
  }
}
