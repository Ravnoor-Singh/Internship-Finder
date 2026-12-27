import { Schema, model, type InferSchemaType } from 'mongoose';

const sourceRunSchema = new Schema(
  {
    key: String,
    name: String,
    mode: String, // api | feed | scrape | external (older records may say search-api)
    status: {
      type: String,
      enum: ['pending', 'running', 'ok', 'error', 'skipped', 'external'],
      default: 'pending',
    },
    found: { type: Number, default: 0 },
    error: String,
    durationMs: Number,
    externalLinks: { type: [{ label: String, url: String, _id: false }], default: [] },
    /** Older records only: what the source searched ("role · country"), left out or could not serve. */
    coverage: {
      searched: { type: [String], default: undefined },
      skipped: { type: [String], default: undefined },
      unsupported: { type: [String], default: undefined },
    },
  },
  { _id: false },
);

const searchHistorySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    trigger: { type: String, enum: ['manual', 'scheduled'], default: 'manual' },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued' },
    roles: { type: [String], default: [] },
    queries: { type: [String], default: [] },
    sources: { type: [sourceRunSchema], default: [] },
    totals: {
      fetched: { type: Number, default: 0 },
      /** Recent listings from earlier searches, shown before the sources answered. */
      cached: { type: Number, default: 0 },
      unique: { type: Number, default: 0 },
      relevant: { type: Number, default: 0 },
      newMatches: { type: Number, default: 0 },
    },
    error: String,
    startedAt: Date,
    finishedAt: Date,
  },
  { timestamps: true },
);
searchHistorySchema.index({ user: 1, createdAt: -1 });

export type SearchHistoryData = InferSchemaType<typeof searchHistorySchema>;
export const SearchHistory = model('SearchHistory', searchHistorySchema);
