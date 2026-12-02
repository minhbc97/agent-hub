import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  ENGINE,
  LIMIT_WINDOW,
  USAGE_STATUS,
  type Engine,
  type EngineInfo,
  type EngineUsage,
  type UsageReport,
  type UsageWindow,
} from '../shared/contracts.ts';
import { noteUsage } from './availability.ts';

/** The header shows "up to 1 min old"; within that, every caller shares one reading. */
const CACHE_MS = 60_000;
const CLAUDE_USAGE_TIMEOUT_MS = 30_000;
const IS_WINDOWS = process.platform === 'win32';
const CODEX_SESSIONS_DIR = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions');
const CODEX_ROLLOUT = /^rollout-.*\.jsonl$/;
const DATE_FOLDER = /^\d+$/;
const USAGE_REQUEST_ID = 'agent-hub-usage';
/** Engines with a plan meter in the header; custom CLIs have no account to read. */
const METERED: Engine[] = [ENGINE.claude, ENGINE.codex, ENGINE.antigravity];

let cached: { at: number; report: Promise<UsageReport> } | null = null;

export function usageReport(engines: EngineInfo[], refresh: boolean): Promise<UsageReport> {
  if (!refresh && cached && Date.now() - cached.at < CACHE_MS) return cached.report;
  const report = readReport(engines);
  cached = { at: Date.now(), report };
  // A failed read must not stick for a minute.
  report.catch(() => (cached = null));
  return report;
}

async function readReport(engines: EngineInfo[]): Promise<UsageReport> {
  const list = await Promise.all(
    METERED.map(async (id): Promise<EngineUsage> => {
      const info = engines.find((e) => e.id === id);
      const base = { engine: id, label: info?.label ?? id, plan: null, windows: [] };
      if (info?.installed === false) return { ...base, status: USAGE_STATUS.notInstalled };
      try {
        if (id === ENGINE.claude) return { ...base, ...(await readClaude(info?.defaultCommand ?? id)) };
        if (id === ENGINE.codex) return { ...base, ...readCodex() };
        return { ...base, ...(await readAntigravity(info?.defaultCommand ?? id)) };
      } catch (err) {
        console.error(`usage: ${id}: ${(err as Error).message}`);
        return { ...base, status: USAGE_STATUS.error };
      }
    }),
  );
  const report = { takenAt: new Date().toISOString(), engines: list };
  noteUsage(report);
  return report;
}

type Reading = Pick<EngineUsage, 'status' | 'plan' | 'windows'>;

const CLAUDE_USAGE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];

/** Claude Code answers a `get_usage` control request without calling a model, using its own login. */
function readClaude(command: string): Promise<Reading> {
  return new Promise((resolve, reject) => {
    // Windows needs shell: true for .cmd shims; POSIX spawns directly so child.kill() ends claude instead of /bin/sh.
    const child = IS_WINDOWS
      ? spawn(`${command} ${CLAUDE_USAGE_ARGS.join(' ')}`, { shell: true, windowsHide: true })
      : spawn(command, CLAUDE_USAGE_ARGS, { shell: false });
    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => finish(new Error('timed out')), CLAUDE_USAGE_TIMEOUT_MS);
    const finish = (out: Reading | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (out instanceof Error) reject(out);
      else resolve(out);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const reading = parseClaudeUsageLine(line);
        if (reading) return finish(reading);
      }
    });
    child.on('error', finish);
    child.on('close', (code) => finish(new Error(`exited with ${code} before answering`)));
    child.stdin.end(
      JSON.stringify({ type: 'control_request', request_id: USAGE_REQUEST_ID, request: { subtype: 'get_usage' } }) +
        '\n',
    );
  });
}

/** One stdout line of `claude --output-format stream-json`; null until the usage answer arrives. */
export function parseClaudeUsageLine(line: string): Reading | null {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  const response = field(field(msg, 'response'), 'response');
  if (field(msg, 'type') !== 'control_response' || !response) return null;
  const limits = field(response, 'rate_limits');
  const windows = [
    claudeWindow(field(limits, 'five_hour'), LIMIT_WINDOW.session),
    claudeWindow(field(limits, 'seven_day'), LIMIT_WINDOW.week),
  ].filter((w): w is UsageWindow => w !== null);
  const plan = field(response, 'subscription_type');
  return {
    status: windows.length ? USAGE_STATUS.ok : USAGE_STATUS.noReading,
    plan: typeof plan === 'string' ? plan : null,
    windows,
  };
}

function claudeWindow(raw: unknown, window: UsageWindow['window']): UsageWindow | null {
  const used = field(raw, 'utilization');
  if (typeof used !== 'number') return null;
  const resetsAt = field(raw, 'resets_at');
  return { window, usedPercent: used, resetsAt: typeof resetsAt === 'string' ? resetsAt : null };
}

/** Codex writes its plan limits into every session log; the newest one is the current reading. */
function readCodex(): Reading {
  const file = newestRollout(CODEX_SESSIONS_DIR);
  if (!file) return { status: USAGE_STATUS.noReading, plan: null, windows: [] };
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const reading = parseCodexRolloutLine(lines[i]!, Date.now());
    if (reading) return reading;
  }
  return { status: USAGE_STATUS.noReading, plan: null, windows: [] };
}

/** Sessions live in YYYY/MM/DD folders, so the newest file is under the last folder name at each level. */
function newestRollout(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && CODEX_ROLLOUT.test(e.name))
    .map((e) => join(dir, e.name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (files[0]) return files[0];
  // Only date folders: other tools keep their own Codex sessions beside them in named subfolders.
  const folders = entries
    .filter((e) => e.isDirectory() && DATE_FOLDER.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const folder of folders) {
    const found = newestRollout(join(dir, folder));
    if (found) return found;
  }
  return null;
}

/** One rollout line; null unless it carries rate limits. A window whose reset already passed reads as 0%. */
export function parseCodexRolloutLine(line: string, now: number): Reading | null {
  if (!line.includes('"rate_limits"')) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  const limits = field(field(msg, 'payload'), 'rate_limits');
  if (!limits) return null;
  const windows = [
    codexWindow(field(limits, 'primary'), LIMIT_WINDOW.session, now),
    codexWindow(field(limits, 'secondary'), LIMIT_WINDOW.week, now),
  ].filter((w): w is UsageWindow => w !== null);
  if (!windows.length) return null;
  const plan = field(limits, 'plan_type');
  return { status: USAGE_STATUS.ok, plan: typeof plan === 'string' ? plan : null, windows };
}

function codexWindow(raw: unknown, window: UsageWindow['window'], now: number): UsageWindow | null {
  const used = field(raw, 'used_percent');
  const resetsAtSec = field(raw, 'resets_at');
  if (typeof used !== 'number') return null;
  if (typeof resetsAtSec !== 'number') return { window, usedPercent: used, resetsAt: null };
  const resetsAtMs = resetsAtSec * 1000;
  if (resetsAtMs <= now) return { window, usedPercent: 0, resetsAt: null };
  return { window, usedPercent: used, resetsAt: new Date(resetsAtMs).toISOString() };
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

/** The CLI writes one log per run; a few newest ones cover the latest sign-in and quota events. */
const ANTIGRAVITY_LOG_DIR = join(homedir(), '.gemini', 'antigravity-cli', 'log');
const ANTIGRAVITY_LOGS_READ = 5;
const ANTIGRAVITY_LOG_FILE = /^cli-(\d{4})\d{4}_\d{6}\.log$/;

const ANTIGRAVITY_USAGE_ARGS = ['-p=/usage', '--output-format', 'json'];
const ANTIGRAVITY_USAGE_TIMEOUT_MS = 30_000;

/** `agy -p=/usage` runs a slash command without a model turn; the CLI logs are the fallback when it fails. */
async function readAntigravity(command: string): Promise<Reading> {
  const reading = await new Promise<Reading | null>((resolve) => {
    const child = execFile(
      command,
      ANTIGRAVITY_USAGE_ARGS,
      { timeout: ANTIGRAVITY_USAGE_TIMEOUT_MS, windowsHide: true },
      (err, stdout) => resolve(err ? null : parseAntigravityUsage(stdout, Date.now())),
    );
    child.stdin?.end();
  });
  return reading ?? readAntigravityLogs();
}

/**
 * Buckets come per model group (Gemini; Claude and GPT), each with a 5-hour and a weekly window.
 * shortcut: each window shows the most-used group, so one group running out holds agents on the other group too;
 * report per group once an agent's model can be mapped to its group.
 */
export function parseAntigravityUsage(stdout: string, now: number): Reading | null {
  let msg: unknown;
  try {
    msg = JSON.parse(stdout);
  } catch {
    return null;
  }
  const groups = field(field(field(msg, 'command'), 'data'), 'groups');
  if (!Array.isArray(groups)) return null;
  const byWindow = new Map<UsageWindow['window'], UsageWindow>();
  const buckets: unknown[] = groups.flatMap((group: unknown) => {
    const list = field(group, 'buckets');
    return Array.isArray(list) ? list : [];
  });
  for (const bucket of buckets) {
    const kind = field(bucket, 'window');
    const window = kind === '5h' ? LIMIT_WINDOW.session : kind === 'weekly' ? LIMIT_WINDOW.week : null;
    const remaining = field(bucket, 'remaining_fraction');
    if (!window || typeof remaining !== 'number') continue;
    // An unused bucket resets at the zero time, which is already past.
    const resetMs = Date.parse(String(field(bucket, 'reset_time')));
    const isLive = Number.isFinite(resetMs) && resetMs > now;
    const next = {
      window,
      usedPercent: isLive ? Math.round((1 - remaining) * 1000) / 10 : 0,
      resetsAt: isLive ? new Date(resetMs).toISOString() : null,
    };
    const prev = byWindow.get(window);
    if (!prev || next.usedPercent > prev.usedPercent) byWindow.set(window, next);
  }
  if (!byWindow.size) return null;
  const windows = [LIMIT_WINDOW.session, LIMIT_WINDOW.week].flatMap((w) => byWindow.get(w) ?? []);
  return { status: USAGE_STATUS.ok, plan: null, windows };
}

/**
 * Without /usage, the CLI logs still tell whether the account is signed in and, when a request was refused for
 * quota, how long until it resets.
 */
function readAntigravityLogs(): Reading {
  if (!existsSync(ANTIGRAVITY_LOG_DIR)) return { status: USAGE_STATUS.noReading, plan: null, windows: [] };
  const logs = readdirSync(ANTIGRAVITY_LOG_DIR)
    .filter((name) => ANTIGRAVITY_LOG_FILE.test(name))
    .sort()
    .slice(-ANTIGRAVITY_LOGS_READ)
    .map((name) => ({ name, text: readFileSync(join(ANTIGRAVITY_LOG_DIR, name), 'utf8') }));
  return parseAntigravityLogs(logs, Date.now());
}

/** Logs oldest first; the last sign-in event and the last quota refusal decide the reading. */
export function parseAntigravityLogs(logs: { name: string; text: string }[], now: number): Reading {
  let isSignedIn: boolean | null = null;
  let quotaResetsAt: number | null = null;
  for (const { name, text } of logs) {
    const year = ANTIGRAVITY_LOG_FILE.exec(name)?.[1];
    for (const line of text.split('\n')) {
      // Sign-in lines also carry the account's email; only the fact of the event is kept.
      if (line.includes('applyAuthResult:')) isSignedIn = true;
      else if (line.includes('(not logged in)')) isSignedIn = false;
      const refused = /RESOURCE_EXHAUSTED.*Resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/.exec(line);
      const at = year ? logLineTime(line, year) : null;
      if (!refused || at === null) continue;
      const [, h = '0', m = '0', s = '0'] = refused;
      quotaResetsAt = at + ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000;
    }
  }
  if (isSignedIn === false) return { status: USAGE_STATUS.notSignedIn, plan: null, windows: [] };
  if (quotaResetsAt !== null && quotaResetsAt > now)
    return {
      status: USAGE_STATUS.ok,
      plan: null,
      windows: [{ window: LIMIT_WINDOW.quota, usedPercent: 100, resetsAt: new Date(quotaResetsAt).toISOString() }],
    };
  return { status: isSignedIn ? USAGE_STATUS.noSource : USAGE_STATUS.noReading, plan: null, windows: [] };
}

/** glog prefix `E1120 11:16:17.259359`: month, day and local time; the year comes from the file name. */
function logLineTime(line: string, year: string): number | null {
  const m = /^[IWEF](\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(line);
  if (!m) return null;
  const [, month, day, hour, minute, second] = m.map(Number) as number[];
  return new Date(Number(year), month! - 1, day, hour, minute, second).getTime();
}
