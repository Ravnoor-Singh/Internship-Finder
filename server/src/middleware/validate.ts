import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { badRequest } from '../utils/errors.js';

type Part = 'body' | 'query' | 'params';

/**
 * Validates and replaces req[part] with the parsed value. Express 5 makes
 * req.query a getter, so parsed query values are stored on req.validatedQuery.
 */
export function validate(schema: ZodType, part: Part = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[part]);
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      const first = details[0];
      // Skip the field prefix when the message already names the field ("Password must contain a number").
      const named = first && first.path && first.message.toLowerCase().includes(first.path.split('.').pop()!.toLowerCase());
      const message = !first ? 'Invalid input' : named || !first.path ? first.message : `${first.path}: ${first.message}`;
      return next(badRequest(message, details));
    }
    if (part === 'query') (req as Request & { validatedQuery: unknown }).validatedQuery = result.data;
    else if (part === 'params') Object.assign(req.params, result.data);
    else req.body = result.data;
    next();
  };
}

export function getQuery<T>(req: Request): T {
  return (req as Request & { validatedQuery: T }).validatedQuery;
}
