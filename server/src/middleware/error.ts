import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { isProd } from '../config/env.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ message: 'Route not found', code: 'NOT_FOUND' });
}

/** Connection-level MongoDB failures (server down, network, buffering timeout) as opposed to bad queries. */
function isDatabaseUnavailable(err: unknown): boolean {
  const name = (err as { name?: string })?.name ?? '';
  const message = (err as { message?: string })?.message ?? '';
  return (
    name === 'MongooseServerSelectionError' ||
    name === 'MongoServerSelectionError' ||
    name === 'MongoNetworkError' ||
    name === 'MongoNotConnectedError' ||
    /buffering timed out|Client must be connected|connection .* closed/i.test(message)
  );
}

/** Answers 503 straight away while the database connection is down, instead of hanging until a timeout. */
export function requireDatabase(_req: Request, res: Response, next: NextFunction) {
  if (mongoose.connection.readyState === 1) return next();
  res.status(503).json({ message: 'The database is not reachable right now. Please try again in a moment.', code: 'DB_UNAVAILABLE' });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ message: err.message, code: err.code, details: err.details });
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'Upload failed';
    return res.status(400).json({ message: msg, code: err.code });
  }
  if (err instanceof mongoose.Error.CastError) {
    return res.status(400).json({ message: 'Invalid identifier', code: 'BAD_ID' });
  }
  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({ message: 'Invalid data', code: 'VALIDATION', details: Object.keys(err.errors) });
  }
  if (isDatabaseUnavailable(err)) {
    logger.error(`Database unavailable on ${req.method} ${req.path}: ${(err as Error)?.message}`);
    return res.status(503).json({ message: 'The database is not reachable right now. Please try again in a moment.', code: 'DB_UNAVAILABLE' });
  }
  if ((err as { code?: number })?.code === 11000) {
    return res.status(409).json({ message: 'Already exists', code: 'DUPLICATE' });
  }
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Malformed JSON', code: 'BAD_JSON' });
  }
  if ((err as { type?: string })?.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body too large', code: 'TOO_LARGE' });
  }
  logger.error(`Unhandled error on ${req.method} ${req.path}:`, err);
  res.status(500).json({
    message: 'Something went wrong on our side. Please try again.',
    code: 'INTERNAL',
    ...(isProd ? {} : { debug: (err as Error)?.message }),
  });
}
