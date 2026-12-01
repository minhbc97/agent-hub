import type { IncomingMessage } from 'node:http';
import { HttpError } from './errors.ts';

export async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = '';
  for await (const chunk of req) {
    s += chunk;
    if (s.length > 1_000_000) throw new HttpError(413, 'errors.bodyTooLarge');
  }
  try {
    const v = s ? JSON.parse(s) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, 'errors.invalidJson');
  }
}

export const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Reads a binary request body up to `maxBytes` (used for image uploads). */
export async function rawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > maxBytes)
      throw new HttpError(413, 'errors.attachmentTooLarge', { maxMb: Math.round(maxBytes / (1024 * 1024)) });
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}
