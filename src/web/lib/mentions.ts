export interface FileMentionTrigger {
  query: string;
  start: number;
  end: number;
}

/**
 * Finds an active `/file` mention token ending at `caret`.
 * Only triggers at the start of input or after whitespace so URLs (`https://...`) and mid-word slashes are ignored.
 */
export function activeFileMention(text: string, caret: number): FileMentionTrigger | null {
  const pos = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, pos);
  const lastSpace = Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n'), before.lastIndexOf('\t'));
  const start = lastSpace + 1;
  const token = before.slice(start);
  if (!token.startsWith('/') || token.startsWith('//') || token.includes('`')) return null;
  return { query: token.slice(1), start, end: pos };
}

/** Replaces the active trigger span with `insertion` followed by a space (reusing an existing trailing space). */
export function applyMention(
  text: string,
  trigger: FileMentionTrigger,
  insertion: string,
): { text: string; caret: number } {
  const after = text.slice(trigger.end);
  const hasTrailingSpace = after.startsWith(' ');
  const spacer = hasTrailingSpace ? '' : ' ';
  const next = text.slice(0, trigger.start) + insertion + spacer + after;
  return { text: next, caret: trigger.start + insertion.length + 1 };
}

export interface PathChip {
  label: string;
  fullPath: string;
  isDir: boolean;
}

const CODE_CHARS = /[\r\n();={}|<>'"`]/;
const COMMON_FILE_EXT =
  /^[A-Za-z0-9._-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|css|scss|html|ya?ml|toml|sql|sh|ps1|py|go|rs|java|kt|png|jpe?g|webp|gif|svg|txt|lock|example|sample|template)$/i;

/**
 * Recognizes workspace file/folder paths inside inline code so Markdown and Composer can render them as chips
 * without turning regular code snippets (`npm test`, `obj.prop`, `v0.4.4`) into chips.
 */
export function parsePathChip(raw: string): PathChip | null {
  const value = raw.trim();
  if (!value || value.length > 260 || CODE_CHARS.test(value)) return null;
  if (/^[a-z]+:\/\//i.test(value)) return null;

  if (value.endsWith('/')) {
    const trimmed = value.replace(/\/+$/, '');
    if (!trimmed || trimmed.startsWith('-')) return null;
    const slash = trimmed.lastIndexOf('/');
    const label = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
    return label ? { label, fullPath: value, isDir: true } : null;
  }

  const hasSlash = value.includes('/');
  if (hasSlash) {
    if (value.startsWith('/') || value.startsWith('-') || value.includes('  ')) return null;
    const slash = value.lastIndexOf('/');
    const label = value.slice(slash + 1);
    return label ? { label, fullPath: value, isDir: false } : null;
  }

  if (COMMON_FILE_EXT.test(value)) return { label: value, fullPath: value, isDir: false };
  return null;
}

/** Extracts unique file/folder chips currently referenced as inline code in a draft message. */
export function extractPathChips(text: string): PathChip[] {
  if (!text.includes('`')) return [];
  const seen = new Set<string>();
  const out: PathChip[] = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const chip = parsePathChip(match[1]!);
    if (!chip || seen.has(chip.fullPath)) continue;
    seen.add(chip.fullPath);
    out.push(chip);
  }
  return out;
}

/** Removes one `` `path` `` mention token from draft text while keeping surrounding spacing tidy. */
export function removePathChip(text: string, fullPath: string): string {
  const token = `\`${fullPath}\``;
  const idx = text.indexOf(token);
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const after = text.slice(idx + token.length);
  if (before.endsWith(' ') && after.startsWith(' ')) return before + after.slice(1);
  if (!before && after.startsWith(' ')) return after.slice(1);
  if (!after && before.endsWith(' ')) return before.slice(0, -1);
  return before + after;
}

/** Converts an OS-picked file or folder path to a workspace-relative POSIX path when inside `repoPath`. */
export function formatPickedPath(pickedPath: string, repoPath: string, isDir: boolean): string {
  const picked = pickedPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!picked) return '';
  const suffix = isDir ? '/' : '';
  const repo = repoPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (repo) {
    const isWin = /^[A-Za-z]:\//.test(repo);
    const cmpPicked = isWin ? picked.toLowerCase() : picked;
    const cmpRepo = isWin ? repo.toLowerCase() : repo;
    if (cmpPicked.startsWith(`${cmpRepo}/`)) return `${picked.slice(repo.length + 1)}${suffix}`;
  }
  return `${picked}${suffix}`;
}
