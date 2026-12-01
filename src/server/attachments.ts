import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { extname, join } from 'node:path';
import {
  ALLOWED_IMAGE_MIMES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  type AllowedImageMime,
  type Attachment,
} from '../shared/contracts.ts';
import { DATA_DIR } from './db.ts';
import { DomainError } from './domain-error.ts';

const MIME_EXT: Record<AllowedImageMime, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const ATTACHMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_NAME_LENGTH = 120;
const DAY_MS = 24 * 60 * 60_000;
export const ORPHAN_MAX_AGE_MS = 60 * 60_000;
export const DEFAULT_RETENTION_DAYS = 30;
export const PRUNE_INTERVAL_MS = 6 * 60 * 60_000;

export function attachmentsRoot(): string {
  return join(DATA_DIR, 'attachments');
}

export function attachmentsDir(workspaceId: string): string {
  return join(attachmentsRoot(), workspaceId);
}

/** Validates MIME type, size and file signature, then stores the image under the workspace's attachments folder. */
export function saveAttachment(workspaceId: string, input: { mime: string; name?: string; bytes: Buffer }): Attachment {
  const mime = input.mime.split(';')[0]!.trim().toLowerCase();
  if (!isAllowedMime(mime)) throw new DomainError('errors.attachmentUnsupportedType');
  if (input.bytes.length === 0 || input.bytes.length > MAX_ATTACHMENT_BYTES)
    throw new DomainError('errors.attachmentTooLarge', { maxMb: Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024)) });
  if (!matchesSignature(mime, input.bytes)) throw new DomainError('errors.attachmentUnsupportedType');

  const id = randomUUID();
  const ext = MIME_EXT[mime];
  const dir = attachmentsDir(workspaceId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}${ext}`), input.bytes);
  return { id, name: cleanName(input.name, ext), mime };
}

/** Reads an attachment by id if it belongs to the workspace; returns null when missing or invalid. */
export function readAttachment(workspaceId: string, id: string): { mime: AllowedImageMime; bytes: Buffer } | null {
  if (!ATTACHMENT_ID.test(id)) return null;
  const dir = attachmentsDir(workspaceId);
  for (const mime of ALLOWED_IMAGE_MIMES) {
    const file = join(dir, `${id}${MIME_EXT[mime]}`);
    if (existsSync(file)) return { mime, bytes: readFileSync(file) };
  }
  return null;
}

/** Absolute path on disk for an attachment, or null if invalid or deleted. */
export function attachmentPath(workspaceId: string, attachment: Attachment): string | null {
  if (!ATTACHMENT_ID.test(attachment.id) || !isAllowedMime(attachment.mime)) return null;
  const file = join(attachmentsDir(workspaceId), `${attachment.id}${MIME_EXT[attachment.mime]}`);
  return existsSync(file) ? file : null;
}

/** Validates attachment references sent with a message against files actually stored in the workspace. */
export function resolveAttachments(workspaceId: string, raw: unknown): Attachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new DomainError('errors.fieldInvalid', { field: 'attachments' });
  if (raw.length > MAX_ATTACHMENTS_PER_MESSAGE)
    throw new DomainError('errors.attachmentLimitReached', { max: MAX_ATTACHMENTS_PER_MESSAGE });
  const seen = new Set<string>();
  const out: Attachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new DomainError('errors.fieldInvalid', { field: 'attachments' });
    const id = typeof (item as Attachment).id === 'string' ? (item as Attachment).id : '';
    const found = findAttachmentMime(workspaceId, id);
    if (!found) throw new DomainError('errors.attachmentNotFound');
    if (seen.has(id)) continue;
    seen.add(id);
    const rawName = typeof (item as Attachment).name === 'string' ? (item as Attachment).name : undefined;
    out.push({ id, name: cleanName(rawName, MIME_EXT[found]), mime: found });
  }
  return out;
}

export function deleteAttachment(workspaceId: string, id: string): boolean {
  if (!ATTACHMENT_ID.test(id)) return false;
  const dir = attachmentsDir(workspaceId);
  for (const mime of ALLOWED_IMAGE_MIMES) {
    const file = join(dir, `${id}${MIME_EXT[mime]}`);
    if (!existsSync(file)) continue;
    unlinkSync(file);
    return true;
  }
  return false;
}

export function deleteWorkspaceAttachments(workspaceId: string): void {
  rmSync(attachmentsDir(workspaceId), { recursive: true, force: true });
}

function configuredRetentionMs(): number {
  const raw = process.env.HUB_ATTACHMENT_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_RETENTION_DAYS * DAY_MS;
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 0) return DEFAULT_RETENTION_DAYS * DAY_MS;
  return days * DAY_MS;
}

/**
 * Deletes uploaded images that are either:
 * - unreferenced by any message and older than `orphanMaxAgeMs` (e.g. pasted then discarded), or
 * - older than `retentionMs` (0 disables age-based expiry while still pruning orphans).
 */
export function pruneAttachments(
  referencedIds: Set<string>,
  opts: { now?: number; orphanMaxAgeMs?: number; retentionMs?: number } = {},
): number {
  const root = attachmentsRoot();
  if (!existsSync(root)) return 0;
  const now = opts.now ?? Date.now();
  const orphanMaxAgeMs = opts.orphanMaxAgeMs ?? ORPHAN_MAX_AGE_MS;
  const retentionMs = opts.retentionMs ?? configuredRetentionMs();
  let removed = 0;

  for (const wsEntry of readdirSync(root, { withFileTypes: true })) {
    if (!wsEntry.isDirectory()) continue;
    const dir = join(root, wsEntry.name);
    const files = readdirSync(dir, { withFileTypes: true });
    let kept = 0;
    for (const entry of files) {
      if (!entry.isFile()) {
        kept++;
        continue;
      }
      const ext = extname(entry.name);
      const id = entry.name.slice(0, entry.name.length - ext.length);
      if (!ATTACHMENT_ID.test(id)) {
        kept++;
        continue;
      }
      const file = join(dir, entry.name);
      const mtimeMs = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
      if (mtimeMs === undefined) continue;
      const age = now - mtimeMs;
      const isExpired = retentionMs > 0 && age >= retentionMs;
      const isStaleOrphan = !referencedIds.has(id) && age >= orphanMaxAgeMs;
      if (!isExpired && !isStaleOrphan) {
        kept++;
        continue;
      }
      try {
        unlinkSync(file);
        removed++;
      } catch {
        kept++;
      }
    }
    if (kept === 0) {
      try {
        rmdirSync(dir);
      } catch {
        /* ignore if a file arrived meanwhile */
      }
    }
  }
  return removed;
}

function findAttachmentMime(workspaceId: string, id: string): AllowedImageMime | null {
  if (!ATTACHMENT_ID.test(id)) return null;
  const dir = attachmentsDir(workspaceId);
  for (const mime of ALLOWED_IMAGE_MIMES) {
    if (existsSync(join(dir, `${id}${MIME_EXT[mime]}`))) return mime;
  }
  return null;
}

function isAllowedMime(mime: string): mime is AllowedImageMime {
  return (ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime);
}

function matchesSignature(mime: AllowedImageMime, b: Buffer): boolean {
  if (mime === 'image/png') return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (mime === 'image/jpeg') return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === 'image/gif') return b.length >= 6 && b.subarray(0, 4).toString('ascii') === 'GIF8';
  if (mime === 'image/webp')
    return (
      b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  return false;
}

function cleanName(raw: string | undefined, ext: string): string {
  const trimmed = (raw ?? '')
    .replace(/[\r\n\0/\\]/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return trimmed || `image${ext}`;
}
