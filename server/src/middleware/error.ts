import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { isProd } from '../config/env.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ message: 'Route not found', code: 'NOT_FOUND' });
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
