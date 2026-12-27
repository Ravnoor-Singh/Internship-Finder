import { Schema, model } from 'mongoose';

/**
 * Job-source responses shared by all instances (see services/sharedCache.ts), so
 * a source is asked once per cache period. Only public listings, never user data.
 * Survives serverless cold starts, unlike the in-memory HTTP cache.
 * MongoDB removes entries automatically once `expiresAt` has passed.
 */
const apiCacheSchema = new Schema(
  {
    /** Hash of the request (method, URL, body), or that key prefixed with "lock:". */
    key: { type: String, required: true, unique: true },
    provider: { type: String, required: true },
    /** The response, gzipped and base64-encoded. */
    body: { type: String, required: true },
    /** Lock documents only: the random token of the request that holds the lock. */
    owner: String,
    /** Lock documents only: when the current owner took the lock. */
    lockedAt: Date,
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true },
);

export const ApiCache = model('ApiCache', apiCacheSchema);
