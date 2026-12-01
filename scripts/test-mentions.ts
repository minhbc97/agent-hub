// Self-check for /file mentions (parser, replacement, path chips, workspace file search).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeFileMention,
  applyMention,
  extractPathChips,
  formatPickedPath,
  parsePathChip,
  removePathChip,
} from '../src/web/lib/mentions.ts';
import { rankEntries, searchWorkspaceFiles } from '../src/server/workspace-files.ts';
import { isGoKey, stepChannel } from '../src/web/lib/shortcuts.ts';

// Trigger detection: only at start or after whitespace, never inside URLs or comments.
assert.deepEqual(activeFileMention('/src/web', 8), { query: 'src/web', start: 0, end: 8 });
assert.deepEqual(activeFileMention('check /comp', 11), { query: 'comp', start: 6, end: 11 });
assert.equal(activeFileMention('visit https://example.com/a', 27), null);
assert.equal(activeFileMention('// comment', 2), null);

// Replacement adds one trailing space (or reuses an existing one) and positions caret after it.
const fileTrigger = activeFileMention('xem /app', 8)!;
assert.deepEqual(applyMention('xem /app', fileTrigger, '`src/web/App.tsx`'), {
  text: 'xem `src/web/App.tsx` ',
  caret: 22,
});

// Workspace file search: includes folders & files, skips node_modules and secret .env files, keeps .env.example.
const repo = mkdtempSync(join(tmpdir(), 'agent-hub-files-'));
try {
  mkdirSync(join(repo, 'src', 'components'), { recursive: true });
  mkdirSync(join(repo, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(repo, 'src', 'components', 'Composer.tsx'), '');
  writeFileSync(join(repo, 'src', 'App.tsx'), '');
  writeFileSync(join(repo, '.env'), 'SECRET=1');
  writeFileSync(join(repo, '.env.local'), 'SECRET=2');
  writeFileSync(join(repo, '.env.example'), 'SECRET=');
  writeFileSync(join(repo, 'node_modules', 'pkg', 'index.js'), '');

  const all = searchWorkspaceFiles(repo, '');
  const paths = all.map((e) => e.path);
  assert.ok(paths.includes('src/'));
  assert.ok(paths.includes('src/components/'));
  assert.ok(paths.includes('src/components/Composer.tsx'));
  assert.ok(paths.includes('.env.example'));
  assert.ok(!paths.includes('.env'));
  assert.ok(!paths.includes('.env.local'));
  assert.ok(!paths.some((p) => p.includes('node_modules')));

  const ranked = rankEntries(all, 'comp');
  assert.equal(ranked[0]?.path, 'src/components/');
  assert.equal(ranked[1]?.path, 'src/components/Composer.tsx');
  assert.ok(searchWorkspaceFiles(repo, '', { kind: 'file' }).every((e) => !e.isDir));
  assert.ok(searchWorkspaceFiles(repo, '', { kind: 'dir' }).every((e) => e.isDir));

  // Path chips: files/folders parse cleanly, while normal code/commands/URLs stay plain inline code.
  assert.deepEqual(parsePathChip('k8s/'), { label: 'k8s', fullPath: 'k8s/', isDir: true });
  assert.deepEqual(parsePathChip('src/web/components/Composer.tsx'), {
    label: 'Composer.tsx',
    fullPath: 'src/web/components/Composer.tsx',
    isDir: false,
  });
  assert.deepEqual(parsePathChip('package.json'), { label: 'package.json', fullPath: 'package.json', isDir: false });
  assert.equal(parsePathChip('npm test'), null);
  assert.equal(parsePathChip('obj.prop'), null);
  assert.equal(parsePathChip('v0.4.4'), null);
  assert.equal(parsePathChip('https://example.com/a'), null);

  assert.deepEqual(
    extractPathChips('Check `k8s/` and `src/App.tsx` then run `npm test`').map((c) => c.label),
    ['k8s', 'App.tsx'],
  );
  assert.equal(removePathChip('Check `k8s/` please', 'k8s/'), 'Check please');
  assert.equal(formatPickedPath('D:\\GMS\\booklink\\k8s', 'D:\\GMS\\booklink', true), 'k8s/');
  assert.equal(formatPickedPath('D:\\GMS\\booklink\\src\\App.tsx', 'D:\\GMS\\booklink', false), 'src/App.tsx');
  assert.equal(formatPickedPath('D:\\Other\\infra', 'D:\\GMS\\booklink', true), 'D:/Other/infra/');
  assert.equal(formatPickedPath('D:\\Other\\notes.md', 'D:\\GMS\\booklink', false), 'D:/Other/notes.md');

  // Keyboard shortcut helpers: chord keys and wrapping channel switcher.
  assert.equal(isGoKey('h'), true);
  assert.equal(isGoKey('n'), true);
  assert.equal(isGoKey('z'), false);
  assert.equal(stepChannel(['needs', 'a1', 'team'], 'needs', -1), 'team');
  assert.equal(stepChannel(['needs', 'a1', 'team'], 'team', 1), 'needs');
  assert.equal(stepChannel(['needs', 'a1', 'team'], 'unknown', 1), 'needs');
  console.log('mention checks passed.');
} finally {
  rmSync(repo, { recursive: true, force: true });
}
