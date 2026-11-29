import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-1234567890';
process.env.ENABLE_SCHEDULER = 'false';
process.env.MONGODB_URI = '';
process.env.SERPAPI_API_KEY = '';
process.env.ADZUNA_APP_ID = '';
process.env.ADZUNA_APP_KEY = '';
process.env.JOOBLE_API_KEY = '';
process.env.AI_API_KEY = '';
process.env.SMTP_HOST = '';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'if-test-'));
process.env.FILE_STORAGE_DIR = dir;
