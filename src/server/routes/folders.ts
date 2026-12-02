import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../http/errors.ts';
import { body, str } from '../http/request.ts';
import { on } from '../http/router.ts';

const run = promisify(execFile);
const WINDOWS_PICKER = fileURLToPath(new URL('../../../scripts/pick-folder.ps1', import.meta.url));

type PickerMode = 'folder' | 'file';
type PickerCommand = { file: string; args: string[] };

function resolveInitialDir(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const abs = resolve(trimmed);
  try {
    return existsSync(abs) && statSync(abs).isDirectory() ? abs : '';
  } catch {
    return '';
  }
}

function pickerCommands(mode: PickerMode, initialDir: string): PickerCommand[] {
  const isFile = mode === 'file';
  switch (process.platform) {
    case 'win32': {
      const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_PICKER, '-Mode', mode];
      if (initialDir) args.push('-InitialDir', initialDir);
      return [{ file: 'powershell.exe', args }];
    }
    case 'darwin': {
      const action = isFile ? 'choose file' : 'choose folder';
      const escaped = initialDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const expr = initialDir
        ? `POSIX path of (${action} default location POSIX file "${escaped}")`
        : `POSIX path of (${action})`;
      return [
        {
          file: 'osascript',
          args: ['-e', 'try', '-e', expr, '-e', 'on error number -128', '-e', 'return ""', '-e', 'end try'],
        },
      ];
    }
    case 'linux': {
      if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return [];
      const zenityArgs = isFile ? ['--file-selection'] : ['--file-selection', '--directory'];
      if (initialDir) zenityArgs.push(`--filename=${initialDir.endsWith(sep) ? initialDir : initialDir + sep}`);
      const kdialogArgs = isFile
        ? ['--getopenfilename', initialDir || '.']
        : ['--getexistingdirectory', initialDir || '.'];
      return [
        { file: 'zenity', args: zenityArgs },
        { file: 'kdialog', args: kdialogArgs },
      ];
    }
    default:
      return [];
  }
}

async function pickPath(mode: PickerMode, initialDir: string): Promise<string | null> {
  for (const command of pickerCommands(mode, initialDir)) {
    try {
      const { stdout } = await run(command.file, command.args, { windowsHide: true, maxBuffer: 4096 });
      const raw = stdout.replace(/\r?\n$/, '');
      if (!raw) return null;
      // macOS osascript returns a trailing slash for folders (e.g. /Users/alice/repo/).
      return process.platform !== 'win32' && raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw;
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
      if (code === 'ENOENT') continue;
      if (process.platform === 'linux' && code === 1) return null;
      throw new HttpError(500, 'errors.folderPickerFailed');
    }
  }
  throw new HttpError(501, 'errors.folderPickerUnavailable');
}

on('POST', '/api/folders/pick', async (req) => {
  const b = await body(req);
  const mode: PickerMode = str(b.mode) === 'file' ? 'file' : 'folder';
  const initialDir = resolveInitialDir(str(b.initialDir));
  return { path: await pickPath(mode, initialDir) };
});
