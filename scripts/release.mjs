#!/usr/bin/env node
/**
 * Prepare a release in one step:
 *   npm run release              -> patch (0.5.1 -> 0.5.2)
 *   npm run release -- minor     -> minor (0.5.1 -> 0.6.0)
 *   npm run release -- 0.6.0     -> explicit version
 *
 * Updates CHANGELOG.md from git commits since the last tag, syncs site/index.html softwareVersion,
 * bumps package.json/package-lock.json, and creates one release commit + git tag.
 * Never pushes or publishes automatically.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' }).trim();

const status = run('git', ['status', '--porcelain']);
if (status) {
  console.error('Working tree is not clean. Commit or stash changes first:\n' + status);
  process.exit(1);
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const bump = process.argv[2] ?? 'patch';

function nextVersion(current, spec) {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const [maj, min, pat] = current.split('.').map(Number);
  if (spec === 'patch') return `${maj}.${min}.${pat + 1}`;
  if (spec === 'minor') return `${maj}.${min + 1}.0`;
  if (spec === 'major') return `${maj + 1}.0.0`;
  throw new Error(`Invalid bump "${spec}". Use patch, minor, major, or X.Y.Z.`);
}

const version = nextVersion(pkg.version, bump);
const tag = `v${version}`;
const today = new Date().toISOString().slice(0, 10);

let lastTag = '';
try {
  lastTag = run('git', ['describe', '--tags', '--abbrev=0']);
} catch {
  // No previous tag yet
}

const range = lastTag ? `${lastTag}..HEAD` : 'HEAD';
const rawCommits = run('git', ['log', range, '--pretty=format:%s'])
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !/^chore:\s*release\b/i.test(line));

if (rawCommits.length === 0) {
  console.error(`No commits found since ${lastTag || 'start'}.`);
  process.exit(1);
}

const notes = rawCommits.map((msg) => `- ${msg}`).join('\n');
const section = `## [${version}] - ${today}\n\n### Changed\n\n${notes}`;

const changelog = readFileSync('CHANGELOG.md', 'utf8');
const unreleasedHeader = '## [Unreleased]';
if (!changelog.includes(unreleasedHeader)) {
  console.error('CHANGELOG.md is missing "## [Unreleased]" heading.');
  process.exit(1);
}
const updatedChangelog = changelog.replace(unreleasedHeader, `${unreleasedHeader}\n\n${section}`);
writeFileSync('CHANGELOG.md', updatedChangelog, 'utf8');

const siteHtml = readFileSync('site/index.html', 'utf8');
const updatedSite = siteHtml.replace(/"softwareVersion":\s*"[^"]+"/, `"softwareVersion": "${version}"`);
writeFileSync('site/index.html', updatedSite, 'utf8');

run('npm', ['version', version, '--no-git-tag-version']);
run('git', ['add', 'CHANGELOG.md', 'site/index.html', 'package.json', 'package-lock.json']);
run('git', ['commit', '-m', `chore: release ${tag}`]);
run('git', ['tag', tag]);

console.log(`\nPrepared release ${tag} (${rawCommits.length} commits).\n`);
console.log('Review CHANGELOG.md if you want to tidy the wording, then run:');
console.log('  git push origin main --follow-tags');
console.log('  npm publish');
