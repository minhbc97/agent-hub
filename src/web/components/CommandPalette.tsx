import {
  Bot,
  CircleHelp,
  Columns3,
  FolderKanban,
  House,
  Inbox,
  Keyboard,
  ListTodo,
  Moon,
  Settings,
  Sun,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { TASK_STATUS } from '@/lib/api';
import { PAGE, useHub } from '@/lib/hub';
import { t } from '@/lib/i18n';
import { modKeyLabel } from '@/lib/shortcuts';
import { Avatar } from '@/components/shared';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const CLOSED_TASK = new Set<string>([TASK_STATUS.done, TASK_STATUS.archived]);

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onOpenTeam,
  onOpenNeeds,
  onOpenAgent,
  onOpenTask,
  onToggleTheme,
  isDark,
  onOpenShortcuts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (page: string) => void;
  onOpenTeam: () => void;
  onOpenNeeds: () => void;
  onOpenAgent: (agentId: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleTheme: () => void;
  isDark: boolean;
  onOpenShortcuts: () => void;
}) {
  const h = useHub();
  const openTasks = h.tasks.filter((task) => !CLOSED_TASK.has(task.status));

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('command.title')}
      description={t('command.placeholder')}
    >
      <Command>
        <CommandInput placeholder={t('command.placeholder')} />
        <CommandList>
          <CommandEmpty>{t('command.empty')}</CommandEmpty>
          <CommandGroup heading={t('command.pages')}>
            <CommandItem onSelect={() => run(() => onNavigate(PAGE.home))}>
              <House />
              <span>{t('nav.home')}</span>
              <CommandShortcut>G H</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(onOpenTeam)}>
              <Inbox />
              <span>{t('nav.inbox')}</span>
              <CommandShortcut>G I</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(onOpenNeeds)}>
              <CircleHelp />
              <span>{t('inbox.needsYou')}</span>
              <CommandShortcut>G N</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(() => onNavigate(PAGE.tasks))}>
              <Columns3 />
              <span>{t('nav.tasks')}</span>
              <CommandShortcut>G T</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(() => onNavigate(PAGE.workflows))}>
              <WorkflowIcon />
              <span>{t('nav.workflows')}</span>
              <CommandShortcut>G W</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(() => onNavigate(PAGE.agents))}>
              <Bot />
              <span>{t('nav.agents')}</span>
              <CommandShortcut>G A</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(() => onNavigate(PAGE.settings))}>
              <Settings />
              <span>{t('nav.settings')}</span>
              <CommandShortcut>G S</CommandShortcut>
            </CommandItem>
          </CommandGroup>

          {h.agents.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t('command.agents')}>
                {h.agents.map((a) => (
                  <CommandItem key={a.id} value={`${a.name} ${a.role}`} onSelect={() => run(() => onOpenAgent(a.id))}>
                    <Avatar agent={a} size={18} />
                    <span>{a.name}</span>
                    {a.role && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{a.role}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {openTasks.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t('command.tasks')}>
                {openTasks.map((task) => (
                  <CommandItem
                    key={task.id}
                    value={`${task.key} ${task.title}`}
                    onSelect={() => run(() => onOpenTask(task.id))}
                  >
                    <ListTodo />
                    <span className="font-mono text-xs text-muted-foreground">{task.key}</span>
                    <span className="min-w-0 flex-1 truncate">{task.title}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {h.workspaces.length > 1 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t('command.workspaces')}>
                {h.workspaces.map((ws) => (
                  <CommandItem
                    key={ws.id}
                    value={`workspace ${ws.name}`}
                    onSelect={() => run(() => h.selectWorkspace(ws.id))}
                  >
                    <FolderKanban />
                    <span>{ws.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          <CommandSeparator />
          <CommandGroup heading={t('command.actions')}>
            <CommandItem onSelect={() => run(onToggleTheme)}>
              {isDark ? <Sun /> : <Moon />}
              <span>{t('common.toggleTheme')}</span>
            </CommandItem>
            <CommandItem onSelect={() => run(onOpenShortcuts)}>
              <Keyboard />
              <span>{t('shortcuts.title')}</span>
              <CommandShortcut>?</CommandShortcut>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const mod = modKeyLabel();
  const groups: { title: string; items: { keys: string[]; label: string }[] }[] = [
    {
      title: t('shortcuts.general'),
      items: [
        { keys: [mod, 'K'], label: t('shortcuts.commandPalette') },
        { keys: ['?'], label: t('shortcuts.showHelp') },
      ],
    },
    {
      title: t('shortcuts.navigation'),
      items: [
        { keys: ['G', 'H'], label: t('nav.home') },
        { keys: ['G', 'I'], label: t('nav.inbox') },
        { keys: ['G', 'N'], label: t('inbox.needsYou') },
        { keys: ['G', 'T'], label: t('nav.tasks') },
        { keys: ['G', 'W'], label: t('nav.workflows') },
        { keys: ['G', 'A'], label: t('nav.agents') },
        { keys: ['G', 'S'], label: t('nav.settings') },
      ],
    },
    {
      title: t('shortcuts.chat'),
      items: [
        { keys: ['C'], label: t('shortcuts.focusComposer') },
        { keys: [mod, 'J'], label: t('shortcuts.toggleTerminal') },
        { keys: ['Alt', '↑ / ↓'], label: t('shortcuts.switchChannel') },
        { keys: ['/'], label: t('shortcuts.mentionFile') },
        { keys: ['Alt', 'U'], label: t('shortcuts.toggleUrgent') },
      ],
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('shortcuts.description')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {groups.map((group) => (
            <section key={group.title} className="grid gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group.title}</h3>
              <div className="grid gap-1.5">
                {group.items.map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-4 text-sm">
                    <span>{item.label}</span>
                    <span className="flex items-center gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
