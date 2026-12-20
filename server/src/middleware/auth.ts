import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { env, isProd } from '../config/env.js';
import { User } from '../models/index.js';
import { unauthorized } from '../utils/errors.js';

export const AUTH_COOKIE = 'if_session';

export interface AuthUser {
  id: string;
  oid: Types.ObjectId;
  email: string;
  name: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface TokenPayload {
  sub: string;
  v: number;
}

export function signToken(userId: string, tokenVersion: number): string {
  return jwt.sign({ sub: userId, v: tokenVersion } satisfies TokenPayload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    algorithm: 'HS256',
  });
}

/** The cookie lives exactly as long as the token inside it (JWT_EXPIRES_IN). */
export function setAuthCookie(res: Response, token: string) {
  const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    ...(exp ? { expires: new Date(exp * 1000) } : { maxAge: 7 * 24 * 3600 * 1000 }),
    path: '/',
  });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(AUTH_COOKIE, { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/' });
}

/** Requires a valid session cookie (or Bearer token for API clients). */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = (req.cookies?.[AUTH_COOKIE] as string | undefined) ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  if (!token) return next(unauthorized());
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as unknown as TokenPayload;
  } catch {
    return next(unauthorized('Your session has expired. Please log in again.'));
  }
  if (!Types.ObjectId.isValid(payload.sub)) return next(unauthorized());
  const user = await User.findById(payload.sub).select('email name tokenVersion').lean();
  if (!user || user.tokenVersion !== payload.v) return next(unauthorized('Your session has expired. Please log in again.'));
  req.user = { id: String(user._id), oid: user._id, email: user.email, name: user.name };
  next();
}

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
