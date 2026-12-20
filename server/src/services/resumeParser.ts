import zlib from 'node:zlib';
import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';
import { extractText, getDocumentProxy } from 'unpdf';
import { AppError } from '../utils/errors.js';

export type ResumeKind = 'pdf' | 'docx' | 'doc';

export const ALLOWED_MIME: Record<string, ResumeKind> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
};

/** Checks the file's real signature, not just its name or claimed type. */
export function detectKind(buf: Buffer): ResumeKind | null {
  if (buf.length < 8) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'docx';
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'doc';
  return null;
}

/** Limits for a DOCX (a ZIP archive) before it is handed to the parser. */
export const DOCX_LIMITS = { maxEntries: 1000, maxTotalUncompressed: 40 * 1024 * 1024 };
/** A CV is a few pages; a 30-page cap keeps parsing time and memory bounded. */
export const MAX_PDF_PAGES = 30;

/**
 * Checks a DOCX archive before parsing: a sane number of entries, a Word
 * document inside, and a bounded total size. Every entry is actually
 * inflated with an output cap, so a "zip bomb" (or an archive whose declared
 * sizes lie) is rejected without ever being expanded in full.
 * Returns a reason when the file must be refused, otherwise null.
 */
export function inspectDocx(buf: Buffer): string | null {
  // End of central directory record: within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return 'not a valid DOCX file';
  const entries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entries === 0xffff || cdOffset === 0xffffffff) return 'archive format not supported';
  if (entries > DOCX_LIMITS.maxEntries) return 'too many parts in the document';
  let p = cdOffset;
  let budget = DOCX_LIMITS.maxTotalUncompressed;
  let hasDocument = false;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return 'damaged document';
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const declared = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name === 'word/document.xml') hasDocument = true;
    if (declared > budget) return 'document is too large once unpacked';
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return 'damaged document';
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + compressed);
    let size: number;
    if (method === 0) size = data.length;
    else if (method === 8) {
      try {
        size = zlib.inflateRawSync(data, { maxOutputLength: budget + 1 }).length;
      } catch {
        return 'document is too large once unpacked, or damaged';
      }
    } else return 'unsupported compression in the document';
    if (size > budget) return 'document is too large once unpacked';
    budget -= size;
  }
  return hasDocument ? null : 'no Word document inside the file';
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Reading the file took too long')), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

export async function extractResumeText(buf: Buffer): Promise<{ kind: ResumeKind; text: string }> {
  const kind = detectKind(buf);
  if (!kind) throw new AppError(415, 'Unsupported file. Please upload a PDF, DOC or DOCX file.', 'UNSUPPORTED_FILE');
  if (kind === 'docx') {
    const problem = inspectDocx(buf);
    if (problem) throw new AppError(422, `We could not read this file: ${problem}. Please upload a normal PDF or DOCX CV.`, 'UNSAFE_FILE');
  }

  let text = '';
  try {
    if (kind === 'pdf') {
      const pdf = await withTimeout(getDocumentProxy(new Uint8Array(buf)), 20_000);
      if (pdf.numPages > MAX_PDF_PAGES) {
        throw new AppError(422, `This PDF has ${pdf.numPages} pages. Please upload your CV only (at most ${MAX_PDF_PAGES} pages).`, 'TOO_MANY_PAGES');
      }
      const result = await withTimeout(extractText(pdf, { mergePages: false }), 25_000);
      text = (Array.isArray(result.text) ? result.text : [result.text]).join('\n');
    } else if (kind === 'docx') {
      const result = await mammoth.extractRawText({ buffer: buf });
      text = result.value;
    } else {
      const extractor = new WordExtractor();
      const doc = await extractor.extract(buf);
      text = doc.getBody();
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    // The parser's own message stays on the server: it can reveal library internals.
    throw new AppError(422, 'We could not read this file. It may be damaged or password protected.', 'PARSE_FAILED');
  }

  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (text.length < 30) {
    throw new AppError(
      422,
      'Very little text was found. If your CV is a scanned image, please upload a text-based PDF or DOCX.',
      'NO_TEXT',
    );
  }
  return { kind, text: text.slice(0, 100_000) };
}
