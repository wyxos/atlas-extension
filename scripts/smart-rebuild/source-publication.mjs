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

// Pushes one released commit to GitHub main, never by force. Later commits wait
// for their own release. Returns false when it could not: the release still stands.
export async function pushReleasedCommit({ name, root, revision, retry, log }) {
  let short = revision;
  try {
    const head = await git(root, ['rev-parse', '--verify', `${revision}^{commit}`]);
    short = head.slice(0, 8);
    await git(root, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/main:${remoteMain}`]);
    if (await isAncestor(root, head, remoteMain)) return true;
    if (!await isAncestor(root, head, 'refs/heads/main')) throw new Error('This release is not on local main.');
    if (!await isAncestor(root, remoteMain, head)) throw new Error('GitHub main has commits that this release does not. Merge them into local main first.');
    await git(root, ['push', '--quiet', 'origin', `${head}:refs/heads/main`]);
    log(`  OK  ${name}: pushed ${short} to GitHub`, 'green');
    return true;
  } catch (error) {
    log(`${name}: released, but ${short} was not pushed to GitHub. ${retry}\n${error.message}`, 'yellow');
    return false;
  }
}

// Pushes what each repository last released, including an earlier push that failed.
// Returns the repositories that could not be pushed.
export async function pushReleasedSource({ repos, stateDirectory, log }) {
  const statePath = path.join(stateDirectory, 'isolated-state.json');
  const released = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')).repos : {};
  const failed = [];
  for (const { name, root } of repos) {
    const revision = released[path.resolve(root).toLowerCase()]?.head;
    if (revision && !await pushReleasedCommit({ name, root, revision, log, retry: 'Run the update again to retry.' })) failed.push(name);
  }
  return failed;
}
