import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  ImagePlus,
  Loader2,
  Paperclip,
  Plus,
  Search,
  Send,
  X,
  Zap,
} from 'lucide-react';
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
  type WorkspaceFileEntry,
} from '@/lib/api';
import { activeFileMention, applyMention, extractPathChips, formatPickedPath, removePathChip } from '@/lib/mentions';
import { qk } from '@/lib/query';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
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

type PathPickerMode = 'all' | 'file' | 'dir';

const IMAGE_ACCEPT = ALLOWED_IMAGE_MIMES.join(',');
const FILES_STALE_MS = 15_000;

/** In an agent's channel the recipient is that agent; in a task thread it starts at the task's assignee. */
export function Composer({
  fixedRecipient,
  taskRecipient,
  recipientId,
  onRecipientChange,
  hideRecipientSelect = false,
  taskId,
  className,
  placeholder: customPlaceholder,
}: {
  fixedRecipient?: Agent;
  taskRecipient?: Agent;
  recipientId?: string;
  onRecipientChange?: (id: string) => void;
  hideRecipientSelect?: boolean;
  taskId?: string;
  className?: string;
  placeholder?: string;
}) {
  const h = useHub();
  const [body, setBody] = useState('');
  const [caret, setCaret] = useState(0);
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  const [pickerMode, setPickerMode] = useState<'file' | 'dir' | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [urgent, setUrgent] = useState(false);
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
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

  const trigger = useMemo(() => activeFileMention(body, caret), [body, caret]);
  const isSlashOpen = pickerMode === null && trigger !== null && trigger.start !== dismissedStart;
  const activePickerMode: PathPickerMode | null = pickerMode ?? (isSlashOpen ? 'all' : null);
  const activeKind = activePickerMode === 'file' || activePickerMode === 'dir' ? activePickerMode : undefined;
  const activeQuery = pickerMode !== null ? pickerQuery : (trigger?.query ?? '');
  const browseActionCount = activePickerMode === 'all' ? 2 : activePickerMode ? 1 : 0;

  const wsId = h.ws?.id ?? '';
  const hasRepo = Boolean(h.ws?.repoPath);
  const filesQuery = useQuery({
    queryKey: qk.workspaceFiles(wsId, activeQuery, activeKind),
    queryFn: () => api.workspaceFiles(wsId, activeQuery, activeKind),
    enabled: activePickerMode !== null && Boolean(wsId) && hasRepo,
    staleTime: FILES_STALE_MS,
    placeholderData: keepPreviousData,
  });
  const matchedFiles = activePickerMode !== null && hasRepo ? (filesQuery.data ?? []) : [];
  const itemCount = activePickerMode !== null ? browseActionCount + matchedFiles.length : 0;
  const safeIndex = itemCount > 0 ? Math.min(activeIndex, itemCount - 1) : 0;
  const pathChips = useMemo(() => extractPathChips(body), [body]);

  const to = fixedRecipient?.id ?? recipientId ?? recipient;
  const setTo = (id: string) => {
    setRecipient(id);
    onRecipientChange?.(id);
  };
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

  const closePicker = () => {
    if (pickerMode !== null) {
      setPickerMode(null);
      setPickerQuery('');
    } else if (trigger) {
      setDismissedStart(trigger.start);
    }
    setActiveIndex(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const openPicker = (mode: 'file' | 'dir') => {
    setPickerMode(mode);
    setPickerQuery('');
    setActiveIndex(0);
  };

  const updatePickerQuery = (nextQuery: string) => {
    setActiveIndex(0);
    if (pickerMode !== null) {
      setPickerQuery(nextQuery);
      return;
    }
    if (!trigger) return;
    const sanitized = nextQuery.replace(/\s+/g, '');
    const nextText = `${body.slice(0, trigger.start)}/${sanitized}${body.slice(trigger.end)}`;
    setBody(nextText);
    setCaret(trigger.start + 1 + sanitized.length);
  };

  const insertInlineCode = (pathText: string, replaceTrigger: typeof trigger) => {
    const token = `\`${pathText}\``;
    setPickerMode(null);
    setPickerQuery('');
    if (replaceTrigger) {
      const next = applyMention(body, replaceTrigger, token);
      setBody(next.text);
      setCaret(next.caret);
      setDismissedStart(null);
      setActiveIndex(0);
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(next.caret, next.caret);
      });
      return;
    }
    const pos = Math.max(0, Math.min(caret, body.length));
    const before = body.slice(0, pos);
    const after = body.slice(pos);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const trail = after.startsWith(' ') ? '' : ' ';
    const nextText = before + lead + token + trail + after;
    const nextCaret = pos + lead.length + token.length + 1;
    setBody(nextText);
    setCaret(nextCaret);
    setDismissedStart(null);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const pickFile = (entry: WorkspaceFileEntry) => {
    insertInlineCode(entry.path, isSlashOpen ? trigger : null);
  };

  const browsePath = async (mode: 'file' | 'folder') => {
    const activeTrigger = isSlashOpen ? trigger : null;
    if (activeTrigger) setDismissedStart(activeTrigger.start);
    setPickerMode(null);
    setPickerQuery('');
    try {
      const res = await api.pickFolder({ mode, initialDir: h.ws?.repoPath || undefined });
      if (!res.path) return;
      const formatted = formatPickedPath(res.path, h.ws?.repoPath ?? '', mode === 'folder');
      if (!formatted) return;
      insertInlineCode(formatted, activeTrigger);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const activateMenuIndex = (idx: number) => {
    if (activePickerMode === 'file') {
      if (idx === 0) void browsePath('file');
      else pickFile(matchedFiles[idx - 1]!);
      return;
    }
    if (activePickerMode === 'dir') {
      if (idx === 0) void browsePath('folder');
      else pickFile(matchedFiles[idx - 1]!);
      return;
    }
    if (idx === 0) void browsePath('file');
    else if (idx === 1) void browsePath('folder');
    else pickFile(matchedFiles[idx - 2]!);
  };

  const addFiles = (files: File[]) => {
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
    setCaret(0);
    setDismissedStart(null);
    setPickerMode(null);
    setPickerQuery('');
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
          '@container relative w-full rounded-xl bg-card ring-1 ring-border focus-within:ring-2 focus-within:ring-ring/40',
          isDragging && 'ring-2 ring-primary',
        )}
      >
        {activePickerMode !== null && (
          <WorkspacePathPicker
            mode={activePickerMode}
            query={activeQuery}
            onQueryChange={updatePickerQuery}
            autoFocusSearch={pickerMode !== null}
            hasRepo={hasRepo}
            isFetching={filesQuery.isFetching}
            entries={matchedFiles}
            activeIndex={safeIndex}
            onActiveIndexChange={setActiveIndex}
            onActivateIndex={activateMenuIndex}
            onPickEntry={pickFile}
            onBrowse={(kind) => void browsePath(kind)}
            onClose={closePicker}
          />
        )}
        {pathChips.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
            {pathChips.map((chip) => (
              <span
                key={chip.fullPath}
                title={chip.fullPath}
                className="inline-flex items-center gap-1 rounded-md bg-info/10 py-0.5 pr-1 pl-2 text-xs font-medium text-info"
              >
                {chip.isDir ? (
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>{chip.label}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('inbox.removeMention')}
                  onClick={() => setBody((cur) => removePathChip(cur, chip.fullPath))}
                  className="size-4 rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </Button>
              </span>
            ))}
          </div>
        )}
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
          ref={textareaRef}
          data-composer-input="true"
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissedStart(null);
            setPickerMode(null);
            setActiveIndex(0);
          }}
          onClick={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'u') {
              e.preventDefault();
              setUrgent((u) => !u);
              return;
            }
            if (isSlashOpen) {
              if (e.key === 'Escape') {
                e.preventDefault();
                closePicker();
                return;
              }
              if (itemCount > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIndex((i) => (i + 1) % itemCount);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIndex((i) => (i - 1 + itemCount) % itemCount);
                  return;
                }
                if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                  e.preventDefault();
                  activateMenuIndex(safeIndex);
                  return;
                }
              }
            }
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
        <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t('inbox.addContext')}>
                <Plus />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-52">
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {t('inbox.addContext')}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => openPicker('file')}>
                <Paperclip />
                <span>{t('inbox.contextFile')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openPicker('dir')}>
                <Folder />
                <span>{t('inbox.contextFolder')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={drafts.length >= MAX_ATTACHMENTS_PER_MESSAGE}
                onSelect={() => fileInputRef.current?.click()}
              >
                <ImagePlus />
                <span>{t('inbox.contextImage')}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {!fixedRecipient && !hideRecipientSelect && (
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger size="sm" className="max-w-48 text-xs" aria-label={t('inbox.recipient')}>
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
          <SwitchField
            size="sm"
            className="gap-1.5 text-xs whitespace-nowrap text-muted-foreground"
            checked={urgent}
            onChange={setUrgent}
            label={
              <>
                <Zap className="size-3.5" />
                {t('inbox.urgent')}
              </>
            }
          />
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-xs whitespace-nowrap text-muted-foreground @[34rem]:inline">{hint}</span>
            <Button size="sm" className="shrink-0" disabled={!canSend}>
              <Send />
              {t('common.send')}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

/** Shared searchable picker used by both `/` mentions and `+` Files / Folder actions. */
function WorkspacePathPicker({
  mode,
  query,
  onQueryChange,
  autoFocusSearch,
  hasRepo,
  isFetching,
  entries,
  activeIndex,
  onActiveIndexChange,
  onActivateIndex,
  onPickEntry,
  onBrowse,
  onClose,
}: {
  mode: PathPickerMode;
  query: string;
  onQueryChange: (q: string) => void;
  autoFocusSearch: boolean;
  hasRepo: boolean;
  isFetching: boolean;
  entries: WorkspaceFileEntry[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onActivateIndex: (index: number) => void;
  onPickEntry: (entry: WorkspaceFileEntry) => void;
  onBrowse: (kind: 'file' | 'folder') => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);
  const browseCount = mode === 'all' ? 2 : 1;
  const totalCount = browseCount + entries.length;
  const searchPlaceholder =
    mode === 'file'
      ? t('inbox.searchFilesPlaceholder')
      : mode === 'dir'
        ? t('inbox.searchFoldersPlaceholder')
        : t('inbox.searchAllPlaceholder');
  const label =
    mode === 'file' ? t('inbox.contextFile') : mode === 'dir' ? t('inbox.contextFolder') : t('inbox.mentionFiles');

  useEffect(() => {
    if (autoFocusSearch) requestAnimationFrame(() => inputRef.current?.focus());
  }, [autoFocusSearch, mode]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <div
      role="listbox"
      aria-label={label}
      className="absolute inset-x-0 bottom-full z-30 mb-2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-md"
    >
      <div className="flex items-center gap-1.5 border-b p-2">
        <InputGroup className="h-8 flex-1 bg-background">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                return;
              }
              if (totalCount > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  onActiveIndexChange((activeIndex + 1) % totalCount);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  onActiveIndexChange((activeIndex - 1 + totalCount) % totalCount);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  onActivateIndex(activeIndex);
                }
              }
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </InputGroup>
        {isFetching && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t('common.cancel')} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="max-h-60 overflow-y-auto p-1">
        {(mode === 'all' || mode === 'file') && (
          <Button
            ref={activeIndex === 0 ? activeItemRef : undefined}
            type="button"
            variant="ghost"
            role="option"
            aria-selected={activeIndex === 0}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onActiveIndexChange(0)}
            onClick={() => onBrowse('file')}
            className={cn(
              'h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-xs font-medium',
              activeIndex === 0 && 'bg-accent text-accent-foreground',
            )}
          >
            <FilePlus2 className="size-3.5 shrink-0 text-primary-ink" />
            <span>{t('inbox.browseFile')}</span>
          </Button>
        )}
        {(mode === 'all' || mode === 'dir') && (
          <Button
            ref={activeIndex === (mode === 'dir' ? 0 : 1) ? activeItemRef : undefined}
            type="button"
            variant="ghost"
            role="option"
            aria-selected={activeIndex === (mode === 'dir' ? 0 : 1)}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onActiveIndexChange(mode === 'dir' ? 0 : 1)}
            onClick={() => onBrowse('folder')}
            className={cn(
              'h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-xs font-medium',
              activeIndex === (mode === 'dir' ? 0 : 1) && 'bg-accent text-accent-foreground',
            )}
          >
            <FolderOpen className="size-3.5 shrink-0 text-primary-ink" />
            <span>{t('inbox.browseFolder')}</span>
          </Button>
        )}
        {!hasRepo ? (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('inbox.workspaceNoFolder')}</p>
        ) : entries.length > 0 ? (
          entries.map((entry, idx) => {
            const optionIndex = idx + browseCount;
            return (
              <Button
                key={entry.path}
                ref={optionIndex === activeIndex ? activeItemRef : undefined}
                type="button"
                variant="ghost"
                role="option"
                aria-selected={optionIndex === activeIndex}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onActiveIndexChange(optionIndex)}
                onClick={() => onPickEntry(entry)}
                className={cn(
                  'h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left font-mono text-xs font-normal',
                  optionIndex === activeIndex && 'bg-accent text-accent-foreground',
                )}
              >
                {entry.isDir ? (
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate">{entry.path}</span>
              </Button>
            );
          })
        ) : (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('inbox.noMatchingFiles')}</p>
        )}
      </div>
    </div>
  );
}
