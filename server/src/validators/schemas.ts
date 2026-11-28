import { z } from 'zod';
import { activeSourceKeys } from '../integrations/sources/index.js';
import { APPLICATION_STATUSES, CURRENCIES, EXPERIENCE_LEVELS, INTERNSHIP_TYPES, WORK_MODES } from '../models/index.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const shortText = (max = 120) => z.string().trim().max(max);
const list = (max = 30, item = shortText()) => z.array(item).max(max).default([]);
/** Source selections keep only sources that exist today, so removed sources are never searched. */
const sourceSelection = list(40, shortText(40)).transform(activeSourceKeys);
const csvList = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)));

export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

export const registerSchema = z.object({
  name: shortText(100).min(1, 'Name is required'),
  email: z.email('Enter a valid email').max(254).transform((e) => e.toLowerCase()),
  password,
});

export const loginSchema = z.object({
  email: z.email('Enter a valid email').transform((e) => e.toLowerCase()),
  password: z.string().min(1, 'Password is required').max(128),
});

export const forgotSchema = z.object({ email: z.email('Enter a valid email').transform((e) => e.toLowerCase()) });
export const resetSchema = z.object({ token: z.string().regex(/^[a-f\d]{64}$/i, 'Invalid or expired link'), password });

export const profileSchema = z.object({
  name: shortText(100).min(1).optional(),
  notificationSettings: z.object({ inApp: z.boolean(), email: z.boolean() }).partial().optional(),
});

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });
export const deleteAccountSchema = z.object({ password: z.string().min(1).max(128) });

export const analysisSchema = z.object({
  summary: shortText(3000).default(''),
  skills: list(150, shortText(60)),
  softSkills: list(50, shortText(60)),
  education: z
    .array(
      z.object({
        institution: shortText(200).default(''),
        degree: shortText(150).default(''),
        field: shortText(150).default(''),
        startYear: shortText(10).default(''),
        endYear: shortText(10).default(''),
        score: shortText(30).default(''),
      }),
    )
    .max(15)
    .default([]),
  experience: z
    .array(
      z.object({
        title: shortText(200).default(''),
        company: shortText(200).default(''),
        duration: shortText(80).default(''),
        description: shortText(3000).default(''),
      }),
    )
    .max(20)
    .default([]),
  projects: z
    .array(z.object({ name: shortText(200).default(''), description: shortText(3000).default(''), technologies: list(40, shortText(60)) }))
    .max(25)
    .default([]),
  qualifications: list(40, shortText(300)),
  yearsOfExperience: z.number().min(0).max(60).default(0),
});

export const preferencesSchema = z.object({
  roles: list(20, shortText(100).min(1)),
  stipend: z
    .object({
      min: z.number().min(0).max(100_000_000).default(0),
      max: z.number().min(0).max(100_000_000).default(0),
      currency: z.enum(CURRENCIES).default('INR'),
      paidOnly: z.boolean().default(false),
      includeUnpaid: z.boolean().default(true),
      includeUndisclosed: z.boolean().default(true),
    })
    .refine((s) => !s.max || s.max >= s.min, 'Maximum stipend must be greater than the minimum'),
  workModes: z.array(z.enum(WORK_MODES)).max(5).default([]),
  remoteWorldwide: z.boolean().default(false),
  remoteEligibility: z.enum(['india', 'anywhere']).default('india'),
  homeCountry: shortText(80).default('India'),
  locations: z.array(z.object({ country: shortText(80).min(1), city: shortText(80).default('') })).max(30).default([]),
  durationMonths: z.object({ min: z.number().min(0).max(36).default(0), max: z.number().min(0).max(36).default(0) }).default({ min: 0, max: 0 }),
  startDate: z.union([z.iso.date(), z.iso.datetime(), z.literal(''), z.null()]).optional(),
  experienceLevels: z.array(z.enum(EXPERIENCE_LEVELS)).max(4).default([]),
  requiredSkills: list(30, shortText(60)),
  excludedKeywords: list(30, shortText(60)),
  datePostedWithinDays: z.number().int().min(0).max(365).default(30),
  workAuthorization: shortText(300).default(''),
  needsVisaSponsorship: z.boolean().default(false),
  internshipTypes: z.array(z.enum(INTERNSHIP_TYPES)).max(5).default([]),
  sources: sourceSelection,
  schedule: z
    .object({
      enabled: z.boolean().default(false),
      frequency: z.enum(['daily', 'weekly']).default('daily'),
      hour: z.number().int().min(0).max(23).default(9),
      dayOfWeek: z.number().int().min(0).max(6).default(1),
    })
    .default({ enabled: false, frequency: 'daily', hour: 9, dayOfWeek: 1 }),
  alerts: z
    .object({ enabled: z.boolean().default(true), minScore: z.number().int().min(0).max(100).default(70) })
    .default({ enabled: true, minScore: 70 }),
});

export const startSearchSchema = z.object({
  sources: sourceSelection,
  roles: list(20, shortText(100)),
});

export const matchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  sort: z.enum(['match', 'stipend', 'recent', 'company']).default('match'),
  view: z.enum(['relevant', 'all', 'excluded']).default('relevant'),
  search: objectId.optional(),
  q: shortText(100).optional(),
  role: shortText(100).optional(),
  minStipend: z.coerce.number().min(0).optional(),
  maxStipend: z.coerce.number().min(0).optional(),
  paid: z.enum(['any', 'paid', 'unpaid']).default('any'),
  modes: csvList,
  countries: csvList,
  worldwide: z.enum(['true', 'false']).optional(),
  sources: csvList,
  minScore: z.coerce.number().min(0).max(100).optional(),
  postedWithinDays: z.coerce.number().int().min(0).max(365).optional(),
  skills: csvList,
  internshipOnly: z.enum(['true', 'false']).optional(),
});

export const idParam = z.object({ id: objectId });
export const sourceKeyParam = z.object({ key: z.string().regex(/^[a-z0-9-]{2,40}$/, 'Unknown source') });
export const jobIdParam = z.object({ jobId: objectId });

export const importPreviewSchema = z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) });

export const importSaveSchema = z.object({
  url: z.url({ protocol: /^https?$/ }).max(2000),
  title: shortText(300).min(1, 'Title is required'),
  company: shortText(200).min(1, 'Company is required'),
  description: shortText(20000).default(''),
  location: shortText(200).default(''),
  workMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  employmentType: shortText(40).default('internship'),
  stipendMin: z.number().min(0).optional(),
  stipendMax: z.number().min(0).optional(),
  stipendCurrency: z.enum(CURRENCIES).optional(),
  stipendPeriod: z.enum(['month', 'year', 'week', 'hour', 'unknown']).default('month'),
  unpaid: z.boolean().default(false),
  duration: shortText(60).default(''),
  postedAt: z.union([z.iso.date(), z.literal('')]).optional(),
  deadline: z.union([z.iso.date(), z.literal('')]).optional(),
  save: z.boolean().default(true),
});

export const applicationCreateSchema = z.object({
  jobId: objectId,
  status: z.enum(APPLICATION_STATUSES).default('interested'),
  notes: shortText(5000).default(''),
});

const optDate = z.union([z.iso.date(), z.iso.datetime(), z.literal(''), z.null()]).optional();
export const applicationUpdateSchema = z.object({
  status: z.enum(APPLICATION_STATUSES).optional(),
  notes: shortText(5000).optional(),
  appliedAt: optDate,
  interviewAt: optDate,
  followUpAt: optDate,
});

export const savedNoteSchema = z.object({ note: shortText(2000).default('') });

export const reportSchema = z.object({
  format: z.enum(['pdf', 'csv']).default('pdf'),
  scope: z.enum(['all', 'shortlisted', 'relevant']).default('relevant'),
  minScore: z.number().int().min(0).max(100).optional(),
  roles: list(20, shortText(100)),
  countries: list(40, shortText(80)),
  workModes: z.array(z.enum(['remote', 'hybrid', 'onsite', 'unknown'])).max(4).default([]),
  sources: list(40, shortText(40)),
  limit: z.number().int().min(1).max(500).default(300),
});
