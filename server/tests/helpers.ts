import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, HeadingLevel } from 'docx';
import { createApp } from '../src/app.js';
import type { HttpClient } from '../src/utils/http.js';

let mongo: MongoMemoryServer | null = null;

export async function startDb() {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('test'));
}

export async function stopDb() {
  await mongoose.disconnect();
  await mongo?.stop();
}

export async function clearDb() {
  const cols = await mongoose.connection.db!.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
}

export const app = () => createApp();

let counter = 0;
export async function newUser(name = 'Test User') {
  const agent = request.agent(createApp());
  const email = `user${Date.now()}${counter++}@example.com`;
  const res = await agent.post('/api/auth/register').send({ name, email, password: 'Passw0rd!' });
  if (res.status !== 201) throw new Error(`register failed ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, id: res.body.user.id as string };
}

export const SAMPLE_CV = `Aarav Sharma
aarav@example.com | github.com/aarav

SUMMARY
Final-year computer science student who builds full stack web apps with the MERN stack.

EDUCATION
B.Tech in Computer Science and Engineering
Punjab Engineering College, Chandigarh
2022 - 2026 | CGPA: 8.6/10

EXPERIENCE
Web Development Intern at PixelCraft Labs
Jun 2025 - Aug 2025
• Built React dashboards and REST APIs with Node.js and Express
• Wrote MongoDB aggregation pipelines

PROJECTS
Campus Marketplace | React, Node.js, MongoDB
• Full stack marketplace with JWT authentication and Tailwind CSS

DevBoard
• Kanban board using TypeScript, Next.js and PostgreSQL

SKILLS
JavaScript, TypeScript, React, Node.js, Express, MongoDB, HTML, CSS, Git, GitHub, Python, C++, SQL

CERTIFICATIONS
Meta Front-End Developer Certificate
`;

export function makePdf(text = SAMPLE_CV): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument();
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(11).text(text);
    doc.end();
  });
}

export async function makeDocx(text = SAMPLE_CV): Promise<Buffer> {
  const paragraphs = text.split('\n').map((line) =>
    /^[A-Z ]{5,}$/.test(line.trim()) ? new Paragraph({ text: line, heading: HeadingLevel.HEADING_2 }) : new Paragraph({ text: line }),
  );
  const doc = new Document({ sections: [{ children: paragraphs }] });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** Fake HTTP client: maps URL substrings to fixture responses (or errors). */
export function fakeHttp(routes: Record<string, unknown | Error>): HttpClient & { calls: string[] } {
  const calls: string[] = [];
  const find = (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error(`No fake route for ${url}`);
    const v = routes[key];
    if (v instanceof Error) throw v;
    return v;
  };
  return {
    calls,
    async getJson<T>(url: string) {
      return find(url) as T;
    },
    async getText(url: string) {
      return String(find(url));
    },
    async postJson<T>(url: string) {
      return find(url) as T;
    },
  };
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 20000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}
