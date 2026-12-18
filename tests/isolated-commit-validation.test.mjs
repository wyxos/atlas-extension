import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runIsolatedUpdate } from '../scripts/smart-rebuild/isolated.mjs';
import { planVersionCommit } from '../scripts/smart-rebuild/version-commit.mjs';
import { git } from '../scripts/smart-rebuild/repository.mjs';
import { fixture } from './helpers/isolated-repair-fixture.mjs';

const scriptName = args => /npm\.cmd run ([^ ;]+)/.exec(args.join(' '))?.[1];
const checks = ['build:desktop:dev', 'test:web', 'prepare:media-tools', 'prepare:extension:stable', 'check', 'test:rust'];

function validatedDesktop(t) {
  const f = fixture(t);
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(desktop.root, file)), { recursive: true });
    fs.writeFileSync(path.join(desktop.root, file), text);
  };
  write('package.json', JSON.stringify({ version: '1.0.0', scripts: Object.fromEntries(checks.map(check => [check, 'node test.mjs'])) }, null, 2) + '\n');
  write('src-tauri/Cargo.toml', '[package]\nname = "atlas-desktop"\nversion = "1.0.0"\n');
  write('src-tauri/Cargo.lock', '[[package]]\nname = "atlas-desktop"\nversion = "1.0.0"\n');
  git(desktop.root, ['add', '.']);
  git(desktop.root, ['commit', '-m', 'Current Desktop checks']);
  // Stands in for Desktop's receipt module; the hook's receipt is a file named by tree.
  write('scripts/validation-receipt.mjs', `import fs from 'node:fs';
import path from 'node:path';
export function validationReceipt(root, tree) {
  return fs.existsSync(path.join(root, '.git', 'atlas-validation', tree)) ? { tree } : null;
}
export function validationToolchain() { return { node: 'v0', rustc: 'rustc 0' }; }
export function writeValidationReceipt(root, tree, basis) {
  fs.mkdirSync(path.join(root, '.git', 'atlas-validation'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'atlas-validation', tree), JSON.stringify({ basis }));
}
`);
  const receipt = (commit) => {
    const directory = path.join(desktop.root, '.git', 'atlas-validation');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, git(desktop.root, ['rev-parse', `${commit}^{tree}`])), '');
  };
  return { f, desktop, receipt };
}

// Stands in for Desktop's planner: it offers every first-parent commit to the
// updater's skip rule and returns the plan the test supplies.
function plannedDesktop(t, plan) {
  const context = validatedDesktop(t);
  const { desktop } = context;
  fs.writeFileSync(path.join(desktop.root, '.git', 'basis-plan.json'), JSON.stringify(plan));
  fs.writeFileSync(path.join(desktop.root, 'scripts', 'validation-basis.mjs'), `import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
export function validationSince(root, head, { skip }) {
  const plan = JSON.parse(fs.readFileSync(path.join(root, '.git', 'basis-plan.json'), 'utf8'));
  const commits = git(root, ['rev-list', '--first-parent', head]).split('\\n');
  const skipped = commits.filter(commit => skip(commit, git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', commit]).split('\\n')));
  fs.writeFileSync(path.join(root, '.git', 'basis-skipped.json'), JSON.stringify(skipped));
  return { base: commits.at(-1), tree: 'f'.repeat(40), commits: commits.filter(commit => !skipped.includes(commit)), files: ['src/a.ts'], plan };
}
`);
  return context;
}

const savedReceipt = (desktop, tree) => {
  const file = path.join(desktop.root, '.git', 'atlas-validation', tree);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8') || '{}') : null;
};

async function update(f, options = {}) {
  const ran = [];
  let validatedTree;
  await runIsolatedUpdate({ ...f, ...options,
    execute: (name, args, options) => {
      const script = scriptName(args);
      if (script && path.basename(options.cwd) === 'desktop') ran.push(script);
      if (name === process.execPath && args[0] === 'scripts/runtime-launcher.mjs') {
        ran.push(`launcher ${args.slice(1).join(' ')}`);
        return Promise.resolve();
      }
      return f.execute(name, args, options);
    },
    buildOverride: async (repo, plans) => {
      if (repo.kind === 'desktop') validatedTree = repo.validatedTree;
      return f.buildOverride(repo, plans);
    } });
  return { ran: ran.sort(), validatedTree };
}

test('a commit-hook receipt for the captured tree skips the updater checks', async t => {
  const { f, desktop, receipt } = validatedDesktop(t);
  receipt('HEAD');
  const { ran, validatedTree } = await update(f);
  assert.deepEqual(ran, []);
  assert.equal(validatedTree, git(desktop.root, ['rev-parse', 'HEAD^{tree}']));
  assert.match(fs.readFileSync(f.logFile, 'utf8'), /reuse commit-hook validation/);
});

test('the receipt for its parent covers an updater version commit', async t => {
  const { f, desktop, receipt } = validatedDesktop(t);
  receipt('HEAD');
  const plan = planVersionCommit(desktop, git(desktop.root, ['rev-parse', 'HEAD']), '1.0.1', 'Fixture release');
  git(desktop.root, ['update-ref', 'refs/heads/main', plan.head]);
  const { ran, validatedTree } = await update(f);
  assert.deepEqual(ran, []);
  assert.equal(validatedTree, plan.tree);
});

test('a commit with more than version changes runs every updater check', async t => {
  const { f, desktop, receipt } = validatedDesktop(t);
  receipt('HEAD');
  const manifest = path.join(desktop.root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  fs.writeFileSync(manifest, JSON.stringify({ ...pkg, version: '1.0.1', dependencies: { added: '1.0.0' } }, null, 2) + '\n');
  git(desktop.root, ['commit', '-am', 'Version and dependency']);
  const { ran } = await update(f);
  assert.deepEqual(ran, [...checks].sort());
});

test('without a receipt the updater runs every check and saves a receipt for the tree', async t => {
  const { f, desktop } = validatedDesktop(t);
  const { ran, validatedTree } = await update(f);
  assert.deepEqual(ran, [...checks].sort());
  assert.deepEqual(savedReceipt(desktop, validatedTree), {});
});

test('a version commit covered by its parent receipt gets a receipt of its own', async t => {
  const { f, desktop, receipt } = validatedDesktop(t);
  receipt('HEAD');
  const parentTree = git(desktop.root, ['rev-parse', 'HEAD^{tree}']);
  const plan = planVersionCommit(desktop, git(desktop.root, ['rev-parse', 'HEAD']), '1.0.1', 'Fixture release');
  git(desktop.root, ['update-ref', 'refs/heads/main', plan.head]);
  await update(f);
  assert.deepEqual(savedReceipt(desktop, plan.tree), { basis: { tree: parentTree, suites: [] } });
});

test('the updater runs only the suites affected since the newest receipt, passing over version commits', async t => {
  const suites = [
    { label: 'type check', launcher: ['typecheck'] },
    { label: 'UI unit tests', npm: 'test:web' },
  ];
  const { f, desktop } = plannedDesktop(t, { full: false, suites, reason: 'Only the suites the staged files affect run.' });
  fs.writeFileSync(path.join(desktop.root, 'source.txt'), 'feature');
  git(desktop.root, ['commit', '-am', 'Feature']);
  const feature = git(desktop.root, ['rev-parse', 'HEAD']);
  const plan = planVersionCommit(desktop, feature, '1.0.1', 'Fixture release');
  git(desktop.root, ['update-ref', 'refs/heads/main', plan.head]);
  const lines = [];
  const { ran, validatedTree } = await update(f, { log: line => lines.push(line) });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(desktop.root, '.git', 'basis-skipped.json'), 'utf8')), [plan.head]);
  assert.deepEqual(ran, ['launcher typecheck', 'test:web']);
  assert.equal(validatedTree, plan.tree);
  assert.match(lines.join('\n'), /only these checks run: type check, UI unit tests/);
  assert.deepEqual(savedReceipt(desktop, plan.tree), { basis: { tree: 'f'.repeat(40), suites: ['type check', 'UI unit tests'] } });
});

test('a full plan since the newest receipt runs every check', async t => {
  const { f } = plannedDesktop(t, { full: true, suites: [], reason: 'Staged changes affect shared tooling or unmapped paths.' });
  const lines = [];
  const { ran } = await update(f, { log: line => lines.push(line) });
  assert.deepEqual(ran, [...checks].sort());
  assert.match(lines.join('\n'), /running every check since [a-f0-9]{8}\. Staged changes affect shared tooling/);
});

test('a dry run reports the validation it would skip without running anything', async t => {
  const { f } = plannedDesktop(t, { full: false, suites: [{ label: 'UI unit tests', npm: 'test:web' }], reason: '' });
  const lines = [];
  await runIsolatedUpdate({ ...f, dryRun: true, log: line => lines.push(line),
    execute: () => assert.fail('a dry run must not run commands') });
  assert.match(lines.join('\n'), /only these checks run: UI unit tests/);
});
