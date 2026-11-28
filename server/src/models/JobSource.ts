import { Schema, model } from 'mongoose';

/**
 * Runtime health of each source adapter (shared, not user data). Written only
 * after a real call to the provider: a user search or a "Test connection".
 */
const jobSourceSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    lastRunAt: Date,
    lastSuccessAt: Date,
    /** Last time the provider returned at least one listing. */
    lastResultsAt: Date,
    lastStatus: { type: String, enum: ['ok', 'error', 'skipped', 'never'], default: 'never' },
    lastError: String,
    /** auth | rate_limit | not_found | server | http | timeout | network | malformed | unknown */
    lastErrorKind: String,
    lastCount: { type: Number, default: 0 },
    lastDurationMs: Number,
    lastTrigger: { type: String, enum: ['search', 'test'] },
    consecutiveFailures: { type: Number, default: 0 },
    totalRuns: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const JobSource = model('JobSource', jobSourceSchema);
