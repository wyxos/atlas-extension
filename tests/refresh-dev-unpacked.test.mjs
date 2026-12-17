import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  readDevExtensionPaths,
  refreshDevFolder,
  refreshDevUnpackedExtensions,
} from '../scripts/refresh-dev-unpacked-extension.mjs';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-dev-refresh-'));
}

function writeBuild(directory, { channel = 'dev', version = '1.0.0', marker = '' } = {}) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ name: 'Atlas Extension', manifest_version: 3, version }));
  fs.writeFileSync(path.join(directory, 'atlas-desktop-compatibility.json'), JSON.stringify({ channel }));
  fs.writeFileSync(path.join(directory, 'marker.txt'), marker);
}

const fakeBuild = (options) => async (destination) => writeBuild(destination, options);

test('creates a missing dev folder from a fresh build', async () => {
  const root = tempRoot();
  const target = path.join(root, 'Dev');

  assert.equal(await refreshDevFolder(target, { build: fakeBuild({ version: '2.0.0' }) }), '2.0.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'))).version, '2.0.0');
  assert.deepEqual(fs.readdirSync(root), ['Dev']);
});

test('replaces a dev folder in place and keeps the previous build', async () => {
  const root = tempRoot();
  const target = path.join(root, 'Dev');
  writeBuild(target, { marker: 'old' });

  await refreshDevFolder(target, { build: fakeBuild({ marker: 'new' }) });

  assert.equal(fs.readFileSync(path.join(target, 'marker.txt'), 'utf8'), 'new');
  assert.equal(fs.readFileSync(path.join(`${target}.atlas-previous`, 'marker.txt'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(root).sort(), ['Dev', 'Dev.atlas-previous']);
});

test('refuses to replace a Stable folder', async () => {
  const root = tempRoot();
  const target = path.join(root, 'Stable');
  writeBuild(target, { channel: 'stable', marker: 'stable' });

  await assert.rejects(refreshDevFolder(target, { build: fakeBuild() }), /Expected a dev Atlas Extension build/);
  assert.equal(fs.readFileSync(path.join(target, 'marker.txt'), 'utf8'), 'stable');
});

test('keeps the current folder when the build is not a dev build', async () => {
  const root = tempRoot();
  const target = path.join(root, 'Dev');
  writeBuild(target, { marker: 'old' });

  await assert.rejects(refreshDevFolder(target, { build: fakeBuild({ channel: 'stable' }) }));
  assert.equal(fs.readFileSync(path.join(target, 'marker.txt'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(root), ['Dev']);
});

test('restores the previous build after an interrupted swap', async () => {
  const root = tempRoot();
  const target = path.join(root, 'Dev');
  writeBuild(`${target}.atlas-previous`, { marker: 'previous' });

  await refreshDevFolder(target, { build: fakeBuild({ marker: 'new' }) });

  assert.equal(fs.readFileSync(path.join(target, 'marker.txt'), 'utf8'), 'new');
  assert.equal(fs.readFileSync(path.join(`${target}.atlas-previous`, 'marker.txt'), 'utf8'), 'previous');
});

test('reads only absolute dev folder paths and defaults to none', () => {
  const root = tempRoot();
  const configuration = path.join(root, 'updater.json');
  fs.writeFileSync(configuration, JSON.stringify({ extensionPaths: [path.join(root, 'Stable')] }));
  assert.deepEqual(readDevExtensionPaths(configuration), []);

  fs.writeFileSync(configuration, JSON.stringify({ devExtensionPaths: ['relative/Dev'] }));
  assert.throws(() => readDevExtensionPaths(configuration), /absolute/);
});

test('skips dev folders while the checkout has uncommitted changes', async () => {
  const root = tempRoot();
  const configuration = path.join(root, 'updater.json');
  const target = path.join(root, 'Dev');
  fs.writeFileSync(configuration, JSON.stringify({ devExtensionPaths: [target] }));
  let built = false;

  await refreshDevUnpackedExtensions(root, configuration, {
    build: async () => { built = true; },
    isClean: async () => false,
  });

  assert.equal(built, false);
  assert.equal(fs.existsSync(target), false);
});
