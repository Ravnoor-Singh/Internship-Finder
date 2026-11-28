import { Schema, model } from 'mongoose';

/** Runtime health of each source adapter (shared, not user data). */
const jobSourceSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    lastRunAt: Date,
    lastSuccessAt: Date,
    lastStatus: { type: String, enum: ['ok', 'error', 'skipped', 'never'], default: 'never' },
    lastError: String,
    lastCount: { type: Number, default: 0 },
    totalRuns: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const JobSource = model('JobSource', jobSourceSchema);
