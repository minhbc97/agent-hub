import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WorkspaceFileEntry } from '../shared/contracts.ts';

const CACHE_TTL_MS = 15_000;
const GIT_TIMEOUT_MS = 4_000;
const MAX_RESULTS = 30;
const MAX_WALK_ENTRIES = 5_000;
const MAX_WALK_DEPTH = 10;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  'coverage',
  '.venv',
  '__pycache__',
]);

const ENV_FILE = /^\.env(?:\..+)?$/i;
const SAFE_ENV_FILE = /^\.env\.(?:example|sample|template)$/i;

const cache = new Map<string, { at: number; entries: WorkspaceFileEntry[] }>();

export type WorkspaceFileKind = 'file' | 'dir';

/** Searches workspace-relative files and folders, preferring git-tracked/unignored paths when inside a git repo. */
export function searchWorkspaceFiles(
  repoPath: string,
  query: string,
  opts: { limit?: number; kind?: WorkspaceFileKind } = {},
): WorkspaceFileEntry[] {
  if (!repoPath) return [];
  const root = resolve(repoPath);
  if (!existsSync(root)) return [];
  const entries = cachedEntries(root);
  const filtered =
    opts.kind === 'file'
      ? entries.filter((e) => !e.isDir)
      : opts.kind === 'dir'
        ? entries.filter((e) => e.isDir)
        : entries;
  return rankEntries(filtered, query, opts.limit ?? MAX_RESULTS);
}

/** Pure ranking helper exported for tests: matches basename first, then full path. */
export function rankEntries(entries: WorkspaceFileEntry[], query: string, limit = MAX_RESULTS): WorkspaceFileEntry[] {
  const q = query.trim().replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!q) {
    // With no query, surface top-level folders and files first instead of burying files under deep hidden folders.
    return [...entries]
      .sort(
        (a, b) =>
          pathDepth(a.path) - pathDepth(b.path) ||
          Number(isHiddenPath(a.path)) - Number(isHiddenPath(b.path)) ||
          Number(b.isDir) - Number(a.isDir) ||
          a.path.localeCompare(b.path),
      )
      .slice(0, limit);
  }

  const scored: { entry: WorkspaceFileEntry; score: number }[] = [];
  for (const entry of entries) {
    const score = matchScore(entry.path.toLowerCase(), q);
    if (score !== null) scored.push({ entry, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score || a.entry.path.length - b.entry.path.length || a.entry.path.localeCompare(b.entry.path),
  );
  return scored.slice(0, limit).map((s) => s.entry);
}

function pathDepth(p: string): number {
  const trimmed = p.endsWith('/') ? p.slice(0, -1) : p;
  let depth = 0;
  for (let i = 0; i < trimmed.length; i++) if (trimmed[i] === '/') depth++;
  return depth;
}

function isHiddenPath(p: string): boolean {
  return p.startsWith('.') || p.includes('/.');
}

function matchScore(lowerPath: string, q: string): number | null {
  const trimmed = lowerPath.endsWith('/') ? lowerPath.slice(0, -1) : lowerPath;
  const slash = trimmed.lastIndexOf('/');
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  if (base === q) return 0;
  if (base.startsWith(q)) return 1;
  if (lowerPath.startsWith(q)) return 2;
  if (base.includes(q)) return 3;
  if (lowerPath.includes(q)) return 4;
  return null;
}

function cachedEntries(root: string): WorkspaceFileEntry[] {
  const now = Date.now();
  const hit = cache.get(root);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.entries;
  const entries = listGitEntries(root) ?? walkEntries(root);
  cache.set(root, { at: now, entries });
  return entries;
}

function listGitEntries(root: string): WorkspaceFileEntry[] | null {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
    });
    const dirs = new Set<string>();
    const files: WorkspaceFileEntry[] = [];
    for (const raw of out.split('\0')) {
      if (!raw) continue;
      const normalized = raw.replace(/\\/g, '/');
      if (isSecretEnvPath(normalized)) continue;
      files.push({ path: normalized, isDir: false });
      collectParentDirs(normalized, dirs);
    }
    const dirEntries: WorkspaceFileEntry[] = [...dirs].sort().map((d) => ({ path: d, isDir: true }));
    files.sort((a, b) => a.path.localeCompare(b.path));
    return [...dirEntries, ...files];
  } catch {
    return null;
  }
}

function walkEntries(root: string): WorkspaceFileEntry[] {
  const dirs: WorkspaceFileEntry[] = [];
  const files: WorkspaceFileEntry[] = [];
  let total = 0;

  const visit = (absDir: string, relDir: string, depth: number) => {
    if (depth > MAX_WALK_DEPTH || total >= MAX_WALK_ENTRIES) return;
    let items;
    try {
      items = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (total >= MAX_WALK_ENTRIES) return;
      if (item.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${item.name}` : item.name;
      if (item.isDirectory()) {
        if (IGNORED_DIRS.has(item.name)) continue;
        dirs.push({ path: `${rel}/`, isDir: true });
        total++;
        visit(join(absDir, item.name), rel, depth + 1);
      } else if (item.isFile()) {
        if (isSecretEnvPath(rel)) continue;
        files.push({ path: rel, isDir: false });
        total++;
      }
    }
  };

  visit(root, '', 0);
  return [...dirs, ...files];
}

function collectParentDirs(filePath: string, dirs: Set<string>): void {
  let idx = filePath.indexOf('/');
  while (idx !== -1) {
    dirs.add(filePath.slice(0, idx + 1));
    idx = filePath.indexOf('/', idx + 1);
  }
}

/** Never suggest .env files that may hold secrets (template files like .env.example stay allowed). */
function isSecretEnvPath(relPath: string): boolean {
  const slash = relPath.lastIndexOf('/');
  const name = slash >= 0 ? relPath.slice(slash + 1) : relPath;
  return ENV_FILE.test(name) && !SAFE_ENV_FILE.test(name);
}
