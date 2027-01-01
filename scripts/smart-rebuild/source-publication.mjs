import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const remoteMain = 'refs/remotes/origin/main';

async function git(root, args) {
  try {
    const { stdout } = await run('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120_000,
      // Nobody may be there to answer a sign-in prompt.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return stdout.trim();
  } catch (error) {
    const detail = error.killed ? 'Git took longer than two minutes.' : error.stderr?.trim() || error.message;
    throw Object.assign(new Error(detail, { cause: error }), { exitCode: error.code });
  }
}

async function isAncestor(root, older, newer) {
  try { await git(root, ['merge-base', '--is-ancestor', older, newer]); return true; }
  catch (error) { if (error.exitCode === 1) return false; throw error; }
}

// Pushes the exact commit each repository last released. Later commits on main
// wait for their own release, and an earlier push that failed is caught up here.
// Returns the repositories that could not be pushed: their release still stands.
export async function pushReleasedSource({ repos, stateDirectory, log }) {
  const statePath = path.join(stateDirectory, 'isolated-state.json');
  const released = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')).repos : {};
  const failed = [];
  for (const repo of repos) {
    const head = released[path.resolve(repo.root).toLowerCase()]?.head;
    if (!head) continue;
    try {
      await git(repo.root, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/main:${remoteMain}`]);
      if (await isAncestor(repo.root, head, remoteMain)) continue;
      if (!await isAncestor(repo.root, remoteMain, head)) throw new Error('GitHub main has commits that this release does not. Merge them into local main first.');
      await git(repo.root, ['push', '--quiet', 'origin', `${head}:refs/heads/main`]);
      log(`  OK  ${repo.name}: pushed ${head.slice(0, 8)} to GitHub`, 'green');
    } catch (error) {
      failed.push(repo.name);
      log(`${repo.name}: released, but ${head.slice(0, 8)} was not pushed to GitHub. Run the update again to retry.\n${error.message}`, 'yellow');
    }
  }
  return failed;
}
