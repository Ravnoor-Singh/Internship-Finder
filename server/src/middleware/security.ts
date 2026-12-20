import type { NextFunction, Request, Response } from 'express';
import rateLimit, { type ClientRateLimitInfo, type Options, type Store } from 'express-rate-limit';
import { env, isTest } from '../config/env.js';
import { RateLimit } from '../models/RateLimit.js';

const json = { message: 'Too many requests. Please wait a moment and try again.', code: 'RATE_LIMITED' };

/**
 * express-rate-limit store kept in MongoDB, so a limit holds across all
 * serverless instances instead of being counted separately by each one.
 * Fixed windows: one atomic upsert per request.
 */
export class MongoRateLimitStore implements Store {
  windowMs = 60_000;
  /** Counts are shared by every instance. */
  localKeys = false;

  constructor(public prefix: string) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private window(now = Date.now()) {
    const start = Math.floor(now / this.windowMs) * this.windowMs;
    return { start, resetTime: new Date(start + this.windowMs) };
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const { start, resetTime } = this.window();
    const doc = await RateLimit.findOne({ key: `${this.prefix}:${key}:${start}` }).lean();
    return doc ? { totalHits: doc.hits, resetTime } : undefined;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const { start, resetTime } = this.window();
    const id = `${this.prefix}:${key}:${start}`;
    const update = { $inc: { hits: 1 }, $setOnInsert: { client: `${this.prefix}:${key}`, expiresAt: resetTime } };
    let doc;
    try {
      doc = await RateLimit.findOneAndUpdate({ key: id }, update, { upsert: true, returnDocument: 'after' }).lean();
    } catch (err) {
      // Two first hits at once: one upsert wins the unique key, the other simply increments it.
      if ((err as { code?: number })?.code !== 11000) throw err;
      doc = await RateLimit.findOneAndUpdate({ key: id }, { $inc: { hits: 1 } }, { returnDocument: 'after' }).lean();
    }
    return { totalHits: doc?.hits ?? 1, resetTime };
  }

  async decrement(key: string): Promise<void> {
    const { start } = this.window();
    await RateLimit.updateOne({ key: `${this.prefix}:${key}:${start}`, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string): Promise<void> {
    await RateLimit.deleteMany({ client: `${this.prefix}:${key}` });
  }
}

/** A limiter whose counts are shared through MongoDB. If MongoDB cannot count, the request is let through. */
export function sharedLimiter(prefix: string, opts: Partial<Options> & { windowMs: number; limit: number }) {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: json,
    passOnStoreError: true,
    store: new MongoRateLimitStore(prefix),
    ...opts,
  });
}

/** Overall API limit: high, and per instance (a database write per request would cost more than it protects). */
export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: isTest ? 10_000 : 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: json,
});

/** Login, register, password reset and other account actions, per IP address. */
export const authLimiter = sharedLimiter('auth', { windowMs: 15 * 60_000, limit: isTest ? 10_000 : 20 });

/**
 * Failed logins per account, whatever the IP address: slows down password
 * guessing spread over many addresses. Successful logins do not count.
 */
export const loginAccountLimiter = sharedLimiter('login', {
  windowMs: 15 * 60_000,
  limit: isTest ? 10_000 : 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String((req.body as { email?: unknown })?.email ?? '').trim().toLowerCase().slice(0, 254) || 'none',
  message: { message: 'Too many failed sign-in attempts for this account. Please wait 15 minutes or reset your password.', code: 'RATE_LIMITED' },
});

export const searchLimiter = sharedLimiter('search', {
  windowMs: 60 * 60_000,
  limit: isTest ? 10_000 : 30,
  message: { message: 'Search limit reached for this hour. Please try again later.', code: 'RATE_LIMITED' },
});

/** Removes keys that could be read as MongoDB operators ($gt, a.b) from bodies. */
function scrub(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = scrub(v, depth + 1);
  }
  return out;
}

export function sanitizeBody(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object') req.body = scrub(req.body);
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const allowedOrigins = () => new Set(env.CLIENT_URL.split(',').map((s) => s.trim().replace(/\/$/, '')));

/**
 * CSRF defence in depth (the session cookie is already SameSite=Lax): a
 * browser request that changes data must come from this site. Requests
 * without an Origin header (API clients, curl, same-origin GETs) pass.
 */
export function checkOrigin(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    /* "null" or malformed origin: refused below */
  }
  const ownHost = req.get('x-forwarded-host')?.split(',')[0].trim() || req.get('host');
  if ((host && host === ownHost) || allowedOrigins().has(origin)) return next();
  res.status(403).json({ message: 'This request did not come from the Internship Finder site.', code: 'BAD_ORIGIN' });
}
