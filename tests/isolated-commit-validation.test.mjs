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
  // Stands in for Desktop's receipt reader; the hook's receipt is a file named by tree.
  write('scripts/validation-receipt.mjs', `import fs from 'node:fs';
import path from 'node:path';
export function validationReceipt(root, tree) {
  return fs.existsSync(path.join(root, '.git', 'atlas-validation', tree)) ? { tree } : null;
}
`);
  const receipt = (commit) => {
    const directory = path.join(desktop.root, '.git', 'atlas-validation');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, git(desktop.root, ['rev-parse', `${commit}^{tree}`])), '');
  };
  return { f, desktop, receipt };
}

async function update(f) {
  const ran = [];
  let validatedTree;
  await runIsolatedUpdate({ ...f,
    execute: (name, args, options) => {
      const script = scriptName(args);
      if (script && path.basename(options.cwd) === 'desktop') ran.push(script);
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

test('without a receipt the updater runs every check', async t => {
  const { f } = validatedDesktop(t);
  const { ran } = await update(f);
  assert.deepEqual(ran, [...checks].sort());
});
