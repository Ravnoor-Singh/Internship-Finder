import fs from 'node:fs/promises';
import path from 'node:path';
import type { Types } from 'mongoose';
import { reportsDir, uploadsDir } from '../config/env.js';
import { StoredFile } from '../models/StoredFile.js';
import { AppError } from '../utils/errors.js';

/**
 * Private file storage for CVs and reports. New files go to MongoDB (works on
 * serverless hosts with no persistent disk). Files written to disk by earlier
 * versions are still read and deleted from the old folders.
 */
export type FileKind = 'resume' | 'report';

// MongoDB documents are limited to 16 MB; leave room for the metadata.
const MAX_BYTES = 15 * 1024 * 1024;

const legacyPath = (kind: FileKind, name: string) => path.join(kind === 'resume' ? uploadsDir : reportsDir, path.basename(name));

export async function saveFile(kind: FileKind, name: string, data: Buffer, meta: { user: Types.ObjectId; contentType: string }) {
  if (data.length > MAX_BYTES) throw new AppError(413, 'This file is too large to store. Try a smaller report or file.', 'FILE_TOO_LARGE');
  await StoredFile.create({ name: path.basename(name), kind, user: meta.user, contentType: meta.contentType, size: data.length, data });
}

export async function readFile(kind: FileKind, name: string): Promise<Buffer | null> {
  // Not .lean(): a lean read returns a raw BSON Binary, while a document gives a real Buffer.
  const doc = await StoredFile.findOne({ name: path.basename(name), kind }).select('+data');
  if (doc?.data?.length) return Buffer.from(doc.data);
  try {
    return await fs.readFile(legacyPath(kind, name));
  } catch {
    return null;
  }
}

export async function deleteFile(kind: FileKind, name: string) {
  await StoredFile.deleteOne({ name: path.basename(name), kind });
  // Older versions stored files on disk; a read-only disk (serverless) is fine to ignore.
  await fs.rm(legacyPath(kind, name), { force: true }).catch(() => undefined);
}

export async function deleteAllFilesOfUser(user: Types.ObjectId) {
  await StoredFile.deleteMany({ user });
}
