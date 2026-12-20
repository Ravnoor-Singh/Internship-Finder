import { Schema, model } from 'mongoose';

/**
 * Request counters for the security-sensitive rate limits (login, register,
 * password reset, searches), shared by every serverless instance. One
 * document per client and fixed window; MongoDB deletes it once the window
 * is over.
 */
const rateLimitSchema = new Schema(
  {
    /** limiter prefix + client key + window start, e.g. "auth:1.2.3.4:1767000000000" */
    key: { type: String, required: true, unique: true },
    /** limiter prefix + client key, used to reset one client */
    client: { type: String, required: true, index: true },
    hits: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { versionKey: false },
);

export const RateLimit = model('RateLimit', rateLimitSchema);
