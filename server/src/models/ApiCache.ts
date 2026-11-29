import { Schema, model } from 'mongoose';

/**
 * Shared cache of paid / quota-limited provider responses (e.g. SerpApi), so a
 * repeated identical search is answered from the database instead of spending
 * quota again. Survives serverless cold starts, unlike the in-memory HTTP cache.
 * MongoDB removes entries automatically once `expiresAt` has passed.
 */
const apiCacheSchema = new Schema(
  {
    /** Provider plus a hash of the request parameters (never includes an API key). */
    key: { type: String, required: true, unique: true },
    provider: { type: String, required: true },
    /** Human-readable description of the request, for debugging (no secrets). */
    label: String,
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
