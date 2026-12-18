import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { git, versionUpdates } from './repository.mjs';
import { versionTree } from './commit-plan.mjs';
import { committedText, committedVersion } from './version-commit.mjs';

const versionFiles = new Set(['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']);

async function desktopModule(repo, name) {
  const module = path.join(repo.root, 'scripts', name);
  return fs.existsSync(module) ? import(pathToFileURL(module).href) : {};
}

/**
 * Decides how much of Desktop's validation the updater must repeat.
 * - receipt: Desktop's pre-commit hook saved a receipt for the captured tree,
 *   or for the parent of an updater version commit (which changes only version
 *   fields). The updater skips its format, check and test steps.
 * - affected: the newest receipted first-parent ancestor is close enough, and
 *   Desktop's own planner maps every change since it (version commits aside)
 *   to a subset of suites. The updater runs only those.
 * - full: anything else, including tooling, unmapped or unreadable paths.
 */
export async function commitHookValidation(repo) {
  const { validationReceipt } = await desktopModule(repo, 'validation-receipt.mjs');
  if (typeof validationReceipt !== 'function') return null;
  const tree = git(repo.root, ['rev-parse', `${repo.head}^{tree}`]);
  const direct = validationReceipt(repo.root, tree);
  if (direct) return { mode: 'receipt', receipt: direct, tree };
  const parents = git(repo.root, ['rev-list', '--parents', '-n', '1', repo.head]).split(' ').slice(1);
  if (parents.length === 1 && onlyVersionChange(repo, parents[0], repo.head)) {
    const parentTree = git(repo.root, ['rev-parse', `${parents[0]}^{tree}`]);
    const receipt = validationReceipt(repo.root, parentTree);
    if (receipt) return { mode: 'receipt', receipt, tree, basis: { tree: parentTree, suites: [] } };
  }
  const { validationSince } = await desktopModule(repo, 'validation-basis.mjs');
  if (typeof validationSince !== 'function') return { mode: 'full', tree, reason: 'Desktop has no receipt for this commit.' };
  const since = validationSince(repo.root, repo.head, {
    skip: (commit, files) => files.length > 0 && files.every(file => versionFiles.has(file))
      && onlyVersionChange(repo, `${commit}^`, commit),
  });
  if (!since) return { mode: 'full', tree, reason: 'No recent commit has a validation receipt.' };
  if (since.plan.full) return { mode: 'full', tree, base: since.base, reason: since.plan.reason };
  return { mode: 'affected', tree, base: since.base, commits: since.commits, files: since.files,
    suites: since.plan.suites, basis: { tree: since.tree, suites: since.plan.suites.map(suite => suite.label) } };
}

export function describeValidation(validation) {
  if (!validation) return 'Desktop: this revision predates validation receipts; running every check.';
  const base = validation.base ? ` since ${validation.base.slice(0, 8)}` : '';
  if (validation.mode === 'receipt') return `Desktop: the commit hook validated ${validation.tree.slice(0, 8)}; skipping the source check and tests.`;
  if (validation.mode === 'full') return `Desktop: running every check${base}. ${validation.reason}`;
  const suites = validation.suites.map(suite => suite.label).join(', ') || 'none';
  return `Desktop: validated${base}; ${validation.commits.length} later commits change ${validation.files.length} files, so only these checks run: ${suites}.`;
}

// Saves a receipt for a tree the updater validated, so later commits can extend
// it. The checks must have run with the same toolchain the hook would report.
export async function recordValidation(repo, tree, basis) {
  const { validationReceipt, validationToolchain, writeValidationReceipt } = await desktopModule(repo, 'validation-receipt.mjs');
  if (![validationReceipt, validationToolchain, writeValidationReceipt].every(item => typeof item === 'function')) return false;
  if (validationReceipt(repo.root, tree)) return true;
  if (JSON.stringify(validationToolchain(repo.root)) !== JSON.stringify(validationToolchain(repo.snapshot))) return false;
  writeValidationReceipt(repo.root, tree, basis);
  return true;
}

function onlyVersionChange(repo, parent, commit) {
  try {
    const tree = git(repo.root, ['rev-parse', `${commit}^{tree}`]);
    const read = (file) => git(repo.root, ['ls-tree', parent, '--', file]) ? committedText(repo.root, parent, file) : null;
    const updates = versionUpdates(repo, committedVersion(repo, commit), read);
    return versionTree(repo.root, parent, updates) === tree;
  } catch {
    return false;
  }
}
