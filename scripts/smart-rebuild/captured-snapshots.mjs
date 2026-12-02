import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { git } from './repository.mjs';

// One supervised process owns the entire batch, including every Git child.
// Re-entering runtime:external for each short Git operation dominates copying.
export async function runCapturedSnapshots(plans, workspace, run) {
  if (!plans.length) return;
  await run(process.execPath, [fileURLToPath(import.meta.url), workspace, JSON.stringify(plans)], workspace);
}

// A destination left by an earlier update is refreshed in place. Git rewrites
// only the files that differ, so Cargo still sees unchanged crates as fresh.
function existingSnapshot(snapshot) {
  if (!fs.existsSync(snapshot)) return 'missing';
  const stat = fs.lstatSync(snapshot);
  const real = fs.realpathSync.native(snapshot);
  if (stat.isSymbolicLink() || path.dirname(real) !== fs.realpathSync.native(path.dirname(snapshot))) {
    throw new Error('Snapshot destination is not a workspace directory.');
  }
  const metadata = path.join(snapshot, '.git');
  if (!stat.isDirectory() || !fs.existsSync(metadata) || !fs.lstatSync(metadata).isDirectory()
    || fs.existsSync(path.join(metadata, 'objects', 'info', 'alternates'))) return 'invalid';
  try {
    const root = fs.realpathSync.native(git(snapshot, ['rev-parse', '--show-toplevel']));
    return path.relative(real, root) === '' ? 'repository' : 'invalid';
  } catch { return 'invalid'; }
}

export function createCapturedSnapshots(plans, workspace, report = () => {}) {
  const base = fs.realpathSync(workspace);
  if (!Array.isArray(plans) || plans.length > 64) throw new Error('Invalid snapshot batch.');
  const destinations = new Set();
  // Reject malformed plans before writing anything. Destinations must stay
  // inside the scope-owned workspace and be new or an earlier captured copy.
  const prepared = plans.map((plan) => {
    const { source, snapshot, head, id } = plan;
    if (typeof source !== 'string' || !path.isAbsolute(source)
      || typeof snapshot !== 'string' || !path.isAbsolute(snapshot)
      || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(head)
      || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('Invalid captured snapshot plan.');
    const relative = path.relative(base, snapshot);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)
      || destinations.has(path.resolve(snapshot).toLowerCase())) {
      throw new Error('Snapshot destination is not a workspace path.');
    }
    let ancestor = path.dirname(snapshot);
    while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
    const resolved = path.relative(base, fs.realpathSync(ancestor));
    if (resolved === '..' || resolved.startsWith(`..${path.sep}`) || path.isAbsolute(resolved)) {
      throw new Error('Snapshot destination escapes the workspace.');
    }
    destinations.add(path.resolve(snapshot).toLowerCase());
    return { ...plan, state: existingSnapshot(snapshot) };
  });
  for (const { source, snapshot, head, id, state } of prepared) {
    let stage = 'initialize';
    try {
      if (state === 'repository') report(`Snapshot ${id}: refresh`);
      else {
        report(`Snapshot ${id}: initialize`);
        // An interrupted earlier copy inside this workspace cannot be reused.
        if (state === 'invalid') fs.rmSync(snapshot, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
        git(base, ['init', snapshot]);
      }
      stage = 'fetch';
      // A fetch transfers objects into an independent object store; unlike a
      // local clone, it creates neither hardlinks nor shared Git metadata.
      git(base, ['-C', snapshot, 'fetch', '--no-tags', '--depth=1', source, head]);
      stage = 'checkout';
      // A forced checkout rewrites every file whose recorded stat changed, so
      // first let Git confirm by content which files really differ.
      try { git(snapshot, ['update-index', '-q', '--refresh']); } catch { /* modified files remain modified */ }
      // Discard edits, repairs and build output from the earlier update so the
      // copy matches a fresh checkout of the captured commit.
      git(snapshot, ['checkout', '--force', '--detach', 'FETCH_HEAD']);
      stage = 'clean';
      git(snapshot, ['-c', 'core.longpaths=true', 'clean', '-ffdxq']);
      stage = 'verify';
      if (git(snapshot, ['rev-parse', 'HEAD']) !== head) throw new Error('Snapshot revision mismatch.');
      if (git(snapshot, ['status', '--porcelain', '--ignored', '--untracked-files=all'])) throw new Error('Snapshot has leftover changes.');
      report(`Snapshot ${id}: verified`);
    } catch (error) {
      throw new Error(`Snapshot ${id} failed during ${stage}: ${error.message}`, { cause: error });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { createCapturedSnapshots(JSON.parse(process.argv[3]), process.argv[2], console.log); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
