import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../scripts/smart-rebuild/repository.mjs';
import { pushReleasedCommit, pushReleasedSource } from '../scripts/smart-rebuild/source-publication.mjs';

function commit(root, message) {
  git(root, ['commit', '--allow-empty', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

function fixture(t, names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-source-publication-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repos = names.map(name => {
    const directory = path.join(root, name), remote = path.join(root, `${name}.git`);
    fs.mkdirSync(directory);
    fs.mkdirSync(remote);
    git(remote, ['init', '--bare', '-b', 'main']);
    git(directory, ['init', '-b', 'main']);
    git(directory, ['config', 'user.email', 'test@example.invalid']);
    git(directory, ['config', 'user.name', 'Test']);
    git(directory, ['remote', 'add', 'origin', remote]);
    commit(directory, 'initial');
    git(directory, ['push', '-q', 'origin', 'main']);
    return { name, root: directory, remote };
  });
  const logs = [];
  return { repos, logs,
    push: heads => {
      fs.writeFileSync(path.join(root, 'isolated-state.json'), JSON.stringify({ schema: 1, repos: Object.fromEntries(
        Object.entries(heads).map(([name, head]) => [path.resolve(root, name).toLowerCase(), { head }])) }));
      return pushReleasedSource({ repos, stateDirectory: root, log: line => logs.push(line) });
    },
    remoteHead: name => git(path.join(root, `${name}.git`), ['rev-parse', 'refs/heads/main']) };
}

test('pushes the released commit and leaves later work for the next release', async t => {
  const f = fixture(t, ['Desktop']);
  commit(f.repos[0].root, 'feature');
  const released = commit(f.repos[0].root, 'version');
  commit(f.repos[0].root, 'started later');
  assert.deepEqual(await f.push({ Desktop: released }), []);
  assert.equal(f.remoteHead('Desktop'), released);
  assert.equal(f.logs.length, 1);
  assert.deepEqual(await f.push({ Desktop: released }), [], 'a repeat has nothing to push');
  assert.equal(f.logs.length, 1);
});

test('never replaces newer GitHub commits, and still pushes the other repository', async t => {
  const f = fixture(t, ['Extension', 'Desktop']);
  const [extension, desktop] = f.repos;
  const base = git(extension.root, ['rev-parse', 'HEAD']);
  const elsewhere = commit(extension.root, 'pushed from another computer');
  git(extension.root, ['push', '-q', 'origin', 'main']);
  git(extension.root, ['reset', '-q', '--hard', base]);
  const diverged = commit(extension.root, 'version');
  const released = commit(desktop.root, 'version');
  assert.deepEqual(await f.push({ Extension: diverged, Desktop: released }), ['Extension']);
  assert.equal(f.remoteHead('Extension'), elsewhere);
  assert.equal(f.remoteHead('Desktop'), released);
  assert.match(f.logs[0], /was not pushed/);
});

test('reports an unreachable remote and catches up on the next run', async t => {
  const f = fixture(t, ['Desktop']);
  const [{ root, remote }] = f.repos;
  const released = commit(root, 'version');
  git(root, ['remote', 'set-url', 'origin', `${remote}-missing`]);
  assert.deepEqual(await f.push({ Desktop: released }), ['Desktop']);
  git(root, ['remote', 'set-url', 'origin', remote]);
  assert.deepEqual(await f.push({ Desktop: released }), []);
  assert.equal(f.remoteHead('Desktop'), released);
});

test('pushes a tagged release only when it is on local main', async t => {
  const f = fixture(t, ['Extension']);
  const [{ name, root }] = f.repos;
  const push = tag => pushReleasedCommit({ name, root, revision: `refs/tags/${tag}`, retry: 'Retry.', log: line => f.logs.push(line) });
  const released = commit(root, 'Release v1.0.0');
  git(root, ['tag', 'v1.0.0']);
  git(root, ['switch', '-q', '-c', 'experiment']);
  commit(root, 'Release v1.1.0');
  git(root, ['tag', 'v1.1.0']);
  assert.equal(await push('v1.1.0'), false);
  assert.match(f.logs[0], /not on local main/);
  assert.equal(await push('v1.0.0'), true);
  assert.equal(f.remoteHead('Extension'), released);
  assert.equal(await push('v9.9.9'), false, 'a missing tag is reported');
});

test('leaves a repository without a release alone', async t => {
  const f = fixture(t, ['Extension']);
  const before = f.remoteHead('Extension');
  commit(f.repos[0].root, 'unreleased');
  assert.deepEqual(await f.push({}), []);
  assert.equal(f.remoteHead('Extension'), before);
});
