import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const schema = z.object({
  // On Vercel the runtime is always a deployed environment: default to production there.
  NODE_ENV: z.enum(['development', 'production', 'test']).default(process.env.VERCEL ? 'production' : 'development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string().optional().default(''),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  FILE_STORAGE_DIR: z.string().default('./storage'),
  // Vercel rejects request bodies over 4.5 MB, so the default there is 4 MB.
  MAX_UPLOAD_MB: z.coerce.number().positive().default(process.env.VERCEL ? 4 : 8),
  /** Secret Vercel Cron sends as "Authorization: Bearer <CRON_SECRET>" to run scheduled searches. */
  CRON_SECRET: z.string().optional().default(''),
  /** Company boards to read, e.g. "greenhouse:stripe,lever:palantir,ashby:ramp". Empty = built-in list. */
  COMPANY_BOARDS: z.string().optional().default(''),
  /** Aggregator APIs that bring in listings from LinkedIn, Indeed, Glassdoor and others. Each is skipped while its key is empty. */
  SERPAPI_API_KEY: z.string().trim().optional().default(''),
  /** How long SerpApi answers are reused, in hours (the plan has a monthly search quota). */
  SERPAPI_CACHE_TTL_HOURS: z.coerce.number().min(0.25).max(168).default(6),
  /** Most provider requests one source makes per search (role x country combinations beyond this are skipped and reported). */
  SEARCH_QUERY_BUDGET: z.coerce.number().int().min(1).max(30).default(6),
  /** Most "site:" Google searches each startup board makes per search (one per role). */
  SERPAPI_SITE_QUERY_BUDGET: z.coerce.number().int().min(0).max(10).default(2),
  ADZUNA_APP_ID: z.string().trim().optional().default(''),
  ADZUNA_APP_KEY: z.string().trim().optional().default(''),
  JOOBLE_API_KEY: z.string().trim().optional().default(''),
  SIMPLIFY_REPOS: z
    .string()
    .default('SimplifyJobs/Summer2027-Internships@dev,SimplifyJobs/New-Grad-Positions@dev'),
  AI_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  MAIL_FROM: z.string().default('Internship Finder <no-reply@example.com>'),
  MATCH_WEIGHTS: z.string().optional().default(''),
  ENABLE_SCHEDULER: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast with a readable message; never print secret values.
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${issues}\nCopy server/.env.example to server/.env and fill it in.`);
  process.exit(1);
}

// On Vercel, default the public URL (CORS, links in emails) to the production domain.
if (!process.env.CLIENT_URL && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
  parsed.data.CLIENT_URL = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

export const storageRoot = path.resolve(process.cwd(), env.FILE_STORAGE_DIR);
export const uploadsDir = path.join(storageRoot, 'resumes');
export const reportsDir = path.join(storageRoot, 'reports');

if (isProd && env.JWT_SECRET.startsWith('change-me')) {
  console.error('Refusing to start in production with the example JWT_SECRET.');
  process.exit(1);
}
