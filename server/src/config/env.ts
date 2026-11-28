import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string().optional().default(''),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  FILE_STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(8),
  SEARCH_API_PROVIDER: z.enum(['serpapi']).default('serpapi'),
  SEARCH_API_KEY: z.string().optional().default(''),
  /** Preferred name for the SerpAPI key; SEARCH_API_KEY still works. */
  SERPAPI_API_KEY: z.string().optional().default(''),
  ADZUNA_APP_ID: z.string().optional().default(''),
  ADZUNA_APP_KEY: z.string().optional().default(''),
  /** Alias accepted for ADZUNA_APP_KEY. */
  ADZUNA_API_KEY: z.string().optional().default(''),
  /** Company boards to read, e.g. "greenhouse:stripe,lever:palantir,ashby:ramp". Empty = built-in list. */
  COMPANY_BOARDS: z.string().optional().default(''),
  JOOBLE_API_KEY: z.string().optional().default(''),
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

// Accept the descriptive key names as aliases, so either spelling works.
parsed.data.SEARCH_API_KEY = parsed.data.SEARCH_API_KEY.trim() || parsed.data.SERPAPI_API_KEY.trim();
parsed.data.ADZUNA_APP_KEY = parsed.data.ADZUNA_APP_KEY.trim() || parsed.data.ADZUNA_API_KEY.trim();
parsed.data.ADZUNA_APP_ID = parsed.data.ADZUNA_APP_ID.trim();
parsed.data.JOOBLE_API_KEY = parsed.data.JOOBLE_API_KEY.trim();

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
