import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { env, isProd } from './env.js';
import { logger } from '../utils/logger.js';

let memoryServer: { stop: () => Promise<boolean> } | null = null;

// Unknown fields in filters are dropped. Operator injection is blocked earlier:
// every input is validated with Zod and request bodies are scrubbed of $-keys.
mongoose.set('strictQuery', true);

/**
 * Connects to MongoDB. When MONGODB_URI is empty (local development only),
 * starts an embedded MongoDB server whose data is kept in server/.data/db,
 * so the app works with zero setup.
 */
export async function connectDatabase(uriOverride?: string): Promise<void> {
  let uri = uriOverride || env.MONGODB_URI;

  if (!uri) {
    if (isProd) throw new Error('MONGODB_URI is required in production');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const dbPath = path.resolve(process.cwd(), '.data', 'db');
    fs.mkdirSync(dbPath, { recursive: true });
    const server = await MongoMemoryServer.create({
      instance: { dbPath, storageEngine: 'wiredTiger', port: 27027, launchTimeout: 90_000 },
    });
    memoryServer = server;
    uri = server.getUri('internship_finder');
    logger.info(`Using embedded local MongoDB (data in ${dbPath})`);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  logger.info('MongoDB connected');
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
