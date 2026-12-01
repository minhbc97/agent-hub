import { MAX_ATTACHMENT_BYTES } from '../../shared/contracts.ts';
import { HttpError } from '../http/errors.ts';
import { body, rawBody, str } from '../http/request.ts';
import { needWorkspace } from '../api/validation.ts';
import { deleteAttachment, readAttachment, resolveAttachments, saveAttachment } from '../attachments.ts';
import { listMessages, referencedAttachmentIds, tokenTotals, getTask } from '../db.ts';
import { retryMessage, sendFromUser, tick } from '../bus.ts';
import { hubEvents, type HubEvent } from '../events.ts';
import { HANDLED, on } from '../http/router.ts';

on('GET', '/api/workspaces/:ws/messages', (_q, _r, p) => listMessages(needWorkspace(p.ws!).id));

on('POST', '/api/workspaces/:ws/attachments', async (req, _r, p) => {
  const ws = needWorkspace(p.ws!);
  const mime = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
  const rawName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '';
  let name = rawName;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    /* keep raw name if malformed */
  }
  const bytes = await rawBody(req, MAX_ATTACHMENT_BYTES);
  return saveAttachment(ws.id, { mime, name, bytes });
});

on('GET', '/api/workspaces/:ws/attachments/:id', (_req, res, p) => {
  const ws = needWorkspace(p.ws!);
  const file = readAttachment(ws.id, p.id!);
  if (!file) throw new HttpError(404, 'errors.attachmentNotFound');
  res
    .writeHead(200, {
      'content-type': file.mime,
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    })
    .end(file.bytes);
  return HANDLED;
});

on('DELETE', '/api/workspaces/:ws/attachments/:id', (_req, _res, p) => {
  const ws = needWorkspace(p.ws!);
  const id = p.id!;
  // Only unattached drafts can be deleted from the composer; never remove an image already in a message.
  if (referencedAttachmentIds(ws.id).has(id)) return { ok: false };
  return { ok: deleteAttachment(ws.id, id) };
});

on('POST', '/api/workspaces/:ws/messages', async (req, _r, p) => {
  const ws = needWorkspace(p.ws!);
  const b = await body(req);
  const to = str(b.to);
  const text = str(b.body);
  const attachments = resolveAttachments(ws.id, b.attachments);
  if (!to || (!text.trim() && !attachments.length)) throw new HttpError(400, 'errors.recipientAndBodyRequired');
  const taskId = str(b.taskId) || null;
  if (taskId && getTask(taskId)?.workspaceId !== ws.id) throw new HttpError(400, 'errors.taskNotFound');
  const msg = sendFromUser(ws.id, to, text, {
    subject: str(b.subject),
    urgent: !!b.urgent,
    taskId,
    attachments,
  });
  tick();
  return msg;
});

on('POST', '/api/messages/:id/retry', (_q, _r, p) => retryMessage(p.id!));

on('GET', '/api/workspaces/:ws/tokens', (_q, _r, p) => {
  const ws = needWorkspace(p.ws!);
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return tokenTotals(ws.id, day.toISOString());
});

on('GET', '/api/events', (req, res) => {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.write(': connected\n\n');
  const send = (e: HubEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  hubEvents.on('change', send);
  req.on('close', () => {
    clearInterval(ping);
    hubEvents.off('change', send);
  });
  return HANDLED;
});
