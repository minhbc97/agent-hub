import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { ImagePlus, Loader2, Send, X, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { useHub } from '@/lib/hub';
import {
  AGENT_STATUS,
  ALLOWED_IMAGE_MIMES,
  api,
  ENGINE,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type Agent,
  type Attachment,
} from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Avatar, SwitchField } from '@/components/shared';

interface DraftAttachment {
  key: string;
  previewUrl: string;
  name: string;
  uploaded: Attachment | null;
}

const IMAGE_ACCEPT = ALLOWED_IMAGE_MIMES.join(',');

/** In an agent's channel the recipient is that agent; in a task thread it starts at the task's assignee. */
export function Composer({
  fixedRecipient,
  taskRecipient,
  taskId,
  className,
  placeholder: customPlaceholder,
}: {
  fixedRecipient?: Agent;
  taskRecipient?: Agent;
  taskId?: string;
  className?: string;
  placeholder?: string;
}) {
  const h = useHub();
  const [body, setBody] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<Set<string>>(new Set());
  const discardedKeysRef = useRef<Set<string>>(new Set());
  const [recipient, setRecipient] = useState(
    () =>
      fixedRecipient?.id ?? taskRecipient?.id ?? h.agents.find((a) => a.isOrchestrator)?.id ?? h.agents[0]?.id ?? '',
  );

  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const to = fixedRecipient?.id ?? recipient;
  const recipientAgent = h.agentById(to);
  // Only Claude's CLI takes messages while it works; the others start their next turn with them.
  const joinsTurn =
    (recipientAgent?.activeEngine ?? recipientAgent?.engine) === ENGINE.claude && !recipientAgent?.paused;
  const hint =
    recipientAgent?.status !== AGENT_STATUS.working
      ? t('inbox.sendHint')
      : joinsTurn
        ? t('inbox.joinsTurnHint')
        : t('inbox.nextTurnHint');

  const isUploading = drafts.some((d) => !d.uploaded);
  const readyAttachments = drafts.map((d) => d.uploaded).filter((a): a is Attachment => a !== null);
  const canSend = (Boolean(body.trim()) || readyAttachments.length > 0) && !isUploading && Boolean(to);

  const addFiles = (files: File[]) => {
    const wsId = h.ws?.id;
    if (!wsId || !files.length) return;
    const room = MAX_ATTACHMENTS_PER_MESSAGE - drafts.length;
    if (room <= 0) {
      toast.error(t('errors.attachmentLimitReached', { max: MAX_ATTACHMENTS_PER_MESSAGE }));
      return;
    }
    const accepted = files.slice(0, room);
    if (files.length > room) toast.error(t('errors.attachmentLimitReached', { max: MAX_ATTACHMENTS_PER_MESSAGE }));

    for (const file of accepted) {
      if (!(ALLOWED_IMAGE_MIMES as readonly string[]).includes(file.type)) {
        toast.error(t('errors.attachmentUnsupportedType'));
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        toast.error(t('errors.attachmentTooLarge', { maxMb: Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024)) }));
        continue;
      }
      const key = crypto.randomUUID();
      const previewUrl = URL.createObjectURL(file);
      urlsRef.current.add(previewUrl);
      const name = file.name || 'image.png';
      setDrafts((cur) => [...cur, { key, previewUrl, name, uploaded: null }]);

      void api
        .uploadAttachment(wsId, file)
        .then((uploaded) => {
          if (discardedKeysRef.current.delete(key)) {
            void api.deleteAttachment(wsId, uploaded.id).catch(() => {});
            return;
          }
          setDrafts((cur) => cur.map((d) => (d.key === key ? { ...d, uploaded, name: uploaded.name } : d)));
        })
        .catch((err: Error) => {
          discardedKeysRef.current.delete(key);
          toast.error(err.message);
          URL.revokeObjectURL(previewUrl);
          urlsRef.current.delete(previewUrl);
          setDrafts((cur) => cur.filter((d) => d.key !== key));
        });
    }
  };

  const removeDraft = (key: string) => {
    const wsId = h.ws?.id;
    setDrafts((cur) => {
      const target = cur.find((d) => d.key === key);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        urlsRef.current.delete(target.previewUrl);
        if (target.uploaded && wsId) void api.deleteAttachment(wsId, target.uploaded.id).catch(() => {});
        else discardedKeysRef.current.add(key);
      }
      return cur.filter((d) => d.key !== key);
    });
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items);
    const images = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (!images.length) return;
    if (!e.clipboardData.getData('text/plain')) e.preventDefault();
    addFiles(images);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const images = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (images.length) addFiles(images);
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSend || !h.ws || !to) return;
    const prevBody = body;
    const prevDrafts = drafts;
    const attachments = readyAttachments;
    // Clear at once: the message shows in the thread as "sending" while the request runs.
    setBody('');
    setUrgent(false);
    setDrafts([]);
    const sent = await h.sendMessage({ to, body: prevBody, urgent, taskId, attachments });
    if (sent) {
      for (const d of prevDrafts) {
        URL.revokeObjectURL(d.previewUrl);
        urlsRef.current.delete(d.previewUrl);
      }
      return;
    }
    // Restore a failed draft so nothing typed or pasted is lost, unless something new was entered meanwhile.
    setBody((current) => current || prevBody);
    setDrafts((current) => (current.length ? current : prevDrafts));
  };

  const placeholder =
    customPlaceholder ??
    (fixedRecipient ? t('inbox.composerTo', { name: fixedRecipient.name }) : t('inbox.composerPlaceholder'));
  return (
    <form onSubmit={send} className={cn('shrink-0 px-6 pb-5', className)}>
      <div
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.items).some((i) => i.kind === 'file')) {
            e.preventDefault();
            setIsDragging(true);
          }
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={cn(
          'w-full rounded-xl bg-card ring-1 ring-border focus-within:ring-2 focus-within:ring-ring/40',
          isDragging && 'ring-2 ring-primary',
        )}
      >
        {drafts.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {drafts.map((d) => (
              <div key={d.key} className="group relative size-16 overflow-hidden rounded-lg border bg-muted">
                <img src={d.previewUrl} alt={d.name} className="size-full object-cover" />
                {!d.uploaded && (
                  <span className="absolute inset-0 flex items-center justify-center bg-background/60">
                    <Loader2 className="size-4 animate-spin" />
                  </span>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-xs"
                  aria-label={t('inbox.removeAttachment')}
                  onClick={() => removeDraft(d.key)}
                  className="absolute top-1 right-1 size-5 rounded-full opacity-90 shadow-xs"
                >
                  <X className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          aria-label={placeholder}
          placeholder={placeholder}
          className="max-h-60 min-h-16 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <Input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <div className="flex items-center gap-3 px-2 pb-2">
          {!fixedRecipient && (
            <Select value={to} onValueChange={setRecipient}>
              <SelectTrigger size="sm" className="text-xs" aria-label={t('inbox.recipient')}>
                <span className="text-muted-foreground">{t('inbox.to')}</span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {h.agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <Avatar agent={a} size={18} />
                    {a.name}
                    {a.isOrchestrator && <span className="text-muted-foreground">{t('agents.orchestrator')}</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('inbox.attachImage')}
            disabled={drafts.length >= MAX_ATTACHMENTS_PER_MESSAGE}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus />
          </Button>
          <SwitchField
            size="sm"
            className="gap-1.5 text-xs text-muted-foreground"
            checked={urgent}
            onChange={setUrgent}
            label={
              <>
                <Zap className="size-3.5" />
                {t('inbox.urgent')}
              </>
            }
          />
          <span className="ml-auto text-xs text-muted-foreground">{hint}</span>
          <Button size="sm" disabled={!canSend}>
            <Send />
            {t('common.send')}
          </Button>
        </div>
      </div>
    </form>
  );
}
