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

export async function extractResumeText(buf: Buffer): Promise<{ kind: ResumeKind; text: string }> {
  const kind = detectKind(buf);
  if (!kind) throw new AppError(415, 'Unsupported file. Please upload a PDF, DOC or DOCX file.', 'UNSUPPORTED_FILE');

  let text = '';
  try {
    if (kind === 'pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const result = await extractText(pdf, { mergePages: false });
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
    throw new AppError(422, 'We could not read this file. It may be damaged or password protected.', 'PARSE_FAILED', {
      reason: (err as Error).message,
    });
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
