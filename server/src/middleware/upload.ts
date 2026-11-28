import multer from 'multer';
import path from 'node:path';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { ALLOWED_MIME } from '../services/resumeParser.js';

const ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx']);

/** Files are held in memory, checked by signature, then written to private storage. */
export const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mimeOk = file.mimetype in ALLOWED_MIME || file.mimetype === 'application/octet-stream';
    if (!ALLOWED_EXT.has(ext) || !mimeOk) {
      return cb(new AppError(415, 'Only PDF, DOC and DOCX files are allowed', 'UNSUPPORTED_FILE'));
    }
    cb(null, true);
  },
}).single('file');
