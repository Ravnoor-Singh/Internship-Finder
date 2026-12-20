import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { env, isProd } from './env.js';
import { logger } from '../utils/logger.js';

let memoryServer: { stop: () => Promise<boolean> } | null = null;
/** The URI of the last successful connection, so a dropped connection can be re-opened. */
let lastUri: string | null = null;
let reconnecting: Promise<void> | null = null;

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

  // Serverless: many small instances, each handling few requests at once. A small pool per
  // instance keeps the total number of Atlas connections well below the cluster's limit.
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, maxPoolSize: 10, minPoolSize: 0, maxIdleTimeMS: 60_000 });
  lastUri = uri;
  logger.info('MongoDB connected');
}

/**
 * Makes sure the database is connected before a request is handled. Cheap when
 * it is. A serverless instance that was paused and resumed, or an idle socket
 * closed by Atlas, can leave the connection dropped; this re-opens it (one
 * attempt shared by all requests that arrive meanwhile) instead of answering
 * "database not reachable" until the driver happens to recover.
 */
export async function ensureDatabase(): Promise<void> {
  const state = mongoose.connection.readyState; // 0 disconnected, 1 connected, 2 connecting, 3 disconnecting
  if (state === 1) return;
  if (state === 2) {
    await mongoose.connection.asPromise();
    return;
  }
  if (!reconnecting) {
    const msg = connectionMessage(state, lastUri !== null);
    if (msg.level === 'warn') logger.warn(msg.text);
    else logger.info(msg.text);
    reconnecting = (async () => {
      if (state === 3) await mongoose.connection.asPromise().catch(() => undefined);
      await connectDatabase(lastUri ?? undefined);
    })().finally(() => {
      reconnecting = null;
    });
  }
  await reconnecting;
}

/**
 * What to log before (re)connecting. A fresh instance's first connection is
 * routine (info); only a connection that had worked and then dropped is a
 * warning, so real drops stand out in the logs.
 */
export function connectionMessage(state: number, hadConnection: boolean): { level: 'info' | 'warn'; text: string } {
  if (!hadConnection) return { level: 'info', text: 'Connecting to MongoDB' };
  return { level: 'warn', text: `MongoDB connection ${state === 3 ? 'is closing' : 'dropped'}; reconnecting` };
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
