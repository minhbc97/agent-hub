// Self-check for chat image attachments: validation, storage, workspace isolation and prompt formatting.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACT, MAX_ATTACHMENTS_PER_MESSAGE, MAX_ATTACHMENT_BYTES, MESSAGE_STATUS } from '../src/shared/contracts.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'agent-hub-attachments-'));
process.env.HUB_DATA = dataDir;

const {
  attachmentPath,
  deleteAttachment,
  deleteWorkspaceAttachments,
  pruneAttachments,
  readAttachment,
  resolveAttachments,
  saveAttachment,
} = await import('../src/server/attachments.ts');
const { formatIncoming } = await import('../src/server/preamble.ts');

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

try {
  // Valid PNG saves, reads back, and resolves inside its own workspace only.
  const saved = saveAttachment('ws-a', { mime: 'image/png', name: 'screen\nshot.png', bytes: PNG_1X1 });
  assert.equal(saved.mime, 'image/png');
  assert.equal(saved.name, 'screen shot.png');
  const loaded = readAttachment('ws-a', saved.id);
  assert.ok(loaded);
  assert.equal(loaded.mime, 'image/png');
  assert.deepEqual(loaded.bytes, PNG_1X1);
  const fullPath = attachmentPath('ws-a', saved);
  assert.ok(fullPath && existsSync(fullPath));

  // Path traversal and cross-workspace lookups are rejected.
  assert.equal(readAttachment('ws-a', '../evil'), null);
  assert.equal(readAttachment('ws-b', saved.id), null);
  assert.throws(() => resolveAttachments('ws-b', [saved]), /attachmentNotFound/);

  // Bad MIME, spoofed magic bytes, empty or oversized buffers are rejected.
  assert.throws(() => saveAttachment('ws-a', { mime: 'image/svg+xml', bytes: Buffer.from('<svg/>') }));
  assert.throws(() => saveAttachment('ws-a', { mime: 'image/png', bytes: Buffer.from('not a png') }));
  assert.throws(() => saveAttachment('ws-a', { mime: 'image/png', bytes: Buffer.alloc(0) }));
  assert.throws(() => saveAttachment('ws-a', { mime: 'image/png', bytes: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1) }));

  // Message attachment list deduplicates and enforces the per-message limit.
  const resolved = resolveAttachments('ws-a', [saved, saved]);
  assert.equal(resolved.length, 1);
  assert.throws(
    () =>
      resolveAttachments(
        'ws-a',
        Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => saved),
      ),
    /attachmentLimitReached/,
  );

  // Prompt includes attachment paths for image-only and text+image messages.
  const msg = {
    id: 'm1',
    workspaceId: 'ws-a',
    fromId: 'user',
    toId: 'a1',
    act: ACT.request,
    subject: '',
    body: '',
    status: MESSAGE_STATUS.queued,
    holdReason: null,
    urgent: false,
    decision: null,
    parentId: null,
    runId: null,
    taskId: null,
    options: [],
    attachments: [saved],
    createdAt: '',
  };
  const formatted = formatIncoming(msg, 'user', undefined, [{ name: saved.name, path: fullPath }]);
  assert.match(formatted, /Attached images/);
  assert.ok(formatted.includes(fullPath));

  deleteWorkspaceAttachments('ws-a');
  assert.equal(readAttachment('ws-a', saved.id), null);

  // Single-file delete + pruning: stale orphans and expired attachments are removed, fresh/active ones stay.
  const freshOrphan = saveAttachment('ws-prune', { mime: 'image/png', bytes: PNG_1X1 });
  const staleOrphan = saveAttachment('ws-prune', { mime: 'image/png', bytes: PNG_1X1 });
  const activeKept = saveAttachment('ws-prune', { mime: 'image/png', bytes: PNG_1X1 });
  const activeExpired = saveAttachment('ws-prune', { mime: 'image/png', bytes: PNG_1X1 });
  const toDelete = saveAttachment('ws-prune', { mime: 'image/png', bytes: PNG_1X1 });
  assert.equal(deleteAttachment('ws-prune', toDelete.id), true);
  assert.equal(deleteAttachment('ws-prune', toDelete.id), false);

  const now = Date.now();
  const twoHoursAgo = new Date(now - 2 * 60 * 60_000);
  const fortyDaysAgo = new Date(now - 40 * 24 * 60 * 60_000);
  utimesSync(attachmentPath('ws-prune', staleOrphan)!, twoHoursAgo, twoHoursAgo);
  utimesSync(attachmentPath('ws-prune', activeExpired)!, fortyDaysAgo, fortyDaysAgo);

  const removed = pruneAttachments(new Set([activeKept.id, activeExpired.id]), {
    now,
    orphanMaxAgeMs: 60 * 60_000,
    retentionMs: 30 * 24 * 60 * 60_000,
  });
  assert.equal(removed, 2);
  assert.ok(readAttachment('ws-prune', freshOrphan.id), 'fresh draft kept');
  assert.ok(readAttachment('ws-prune', activeKept.id), 'referenced recent image kept');
  assert.equal(readAttachment('ws-prune', staleOrphan.id), null, 'stale orphan removed');
  assert.equal(readAttachment('ws-prune', activeExpired.id), null, 'expired image removed');

  console.log('attachment checks passed.');
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
