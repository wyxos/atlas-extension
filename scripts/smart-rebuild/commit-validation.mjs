import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { git, versionUpdates } from './repository.mjs';
import { versionTree } from './commit-plan.mjs';
import { committedText, committedVersion } from './version-commit.mjs';

// Desktop's pre-commit hook saves a receipt for each tree it fully validated.
// An updater version commit changes only version fields, so the receipt for
// its parent also covers it. Anything else runs the updater's own checks.
export async function commitHookValidation(repo) {
  const module = path.join(repo.root, 'scripts', 'validation-receipt.mjs');
  if (!fs.existsSync(module)) return null;
  const { validationReceipt } = await import(pathToFileURL(module).href);
  if (typeof validationReceipt !== 'function') return null;
  const tree = git(repo.root, ['rev-parse', `${repo.head}^{tree}`]);
  const direct = validationReceipt(repo.root, tree);
  if (direct) return { receipt: direct, tree };
  const parents = git(repo.root, ['rev-list', '--parents', '-n', '1', repo.head]).split(' ').slice(1);
  if (parents.length !== 1) return null;
  const receipt = validationReceipt(repo.root, git(repo.root, ['rev-parse', `${parents[0]}^{tree}`]));
  return receipt && onlyVersionChange(repo, parents[0], tree) ? { receipt, tree } : null;
}

function onlyVersionChange(repo, parent, tree) {
  try {
    const read = (file) => git(repo.root, ['ls-tree', parent, '--', file]) ? committedText(repo.root, parent, file) : null;
    const updates = versionUpdates(repo, committedVersion(repo, repo.head), read);
    return versionTree(repo.root, parent, updates) === tree;
  } catch {
    return false;
  }
}
