import { Schema, model, type InferSchemaType } from 'mongoose';

export const WORK_MODES = ['remote', 'wfh', 'hybrid', 'onsite', 'flexible'] as const;
export const EXPERIENCE_LEVELS = ['internship', 'entry', 'junior', 'mid'] as const;
export const INTERNSHIP_TYPES = ['internship', 'part-time', 'full-time', 'contract', 'apprenticeship'] as const;
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'CHF', 'NOK', 'SEK', 'DKK', 'CAD', 'AUD'] as const;

const locationSchema = new Schema(
  { country: { type: String, required: true, maxlength: 80 }, city: { type: String, maxlength: 80, default: '' } },
  { _id: false },
);

const preferencesSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    roles: { type: [String], default: [] },
    stipend: {
      min: { type: Number, default: 0, min: 0 },
      max: { type: Number, default: 0, min: 0 }, // 0 = no maximum
      currency: { type: String, enum: CURRENCIES, default: 'INR' },
      paidOnly: { type: Boolean, default: false },
      includeUnpaid: { type: Boolean, default: true },
      includeUndisclosed: { type: Boolean, default: true },
    },
    workModes: { type: [{ type: String, enum: WORK_MODES }], default: ['remote', 'wfh', 'hybrid', 'onsite'] },
    remoteWorldwide: { type: Boolean, default: true },
    // 'india' = remote roles must accept applicants from the home country; 'anywhere' = any remote role.
    remoteEligibility: { type: String, enum: ['india', 'anywhere'], default: 'india' },
    homeCountry: { type: String, default: 'India' },
    locations: { type: [locationSchema], default: [{ country: 'India', city: '' }] },
    durationMonths: {
      min: { type: Number, default: 0, min: 0 },
      max: { type: Number, default: 0, min: 0 },
    },
    startDate: { type: Date },
    experienceLevels: { type: [{ type: String, enum: EXPERIENCE_LEVELS }], default: ['internship', 'entry'] },
    requiredSkills: { type: [String], default: [] },
    excludedKeywords: { type: [String], default: [] },
    datePostedWithinDays: { type: Number, default: 30, min: 0 }, // 0 = any time
    workAuthorization: { type: String, default: '', maxlength: 300 },
    needsVisaSponsorship: { type: Boolean, default: false },
    internshipTypes: { type: [{ type: String, enum: INTERNSHIP_TYPES }], default: ['internship'] },
    sources: { type: [String], default: [] }, // empty = all available sources
    schedule: {
      enabled: { type: Boolean, default: false },
      frequency: { type: String, enum: ['daily', 'weekly'], default: 'daily' },
      hour: { type: Number, default: 9, min: 0, max: 23 },
      dayOfWeek: { type: Number, default: 1, min: 0, max: 6 },
      nextRunAt: Date,
      lastRunAt: Date,
    },
    alerts: {
      enabled: { type: Boolean, default: true },
      minScore: { type: Number, default: 70, min: 0, max: 100 },
    },
  },
  { timestamps: true },
);

preferencesSchema.index({ 'schedule.enabled': 1, 'schedule.nextRunAt': 1 });

export type PreferencesData = InferSchemaType<typeof preferencesSchema>;
export const UserPreferences = model('UserPreferences', preferencesSchema);
