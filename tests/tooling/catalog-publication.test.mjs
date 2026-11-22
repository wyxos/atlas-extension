import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { catalogBuildDirectory } from '../../scripts/smart-rebuild/catalog-publication.mjs';
import { runIsolatedUpdate } from '../../scripts/smart-rebuild/isolated.mjs';
import { artifactFingerprint, git } from '../../scripts/smart-rebuild/repository.mjs';
import { fixture } from '../helpers/isolated-repair-fixture.mjs';

function catalogFixture(t) {
  const f = fixture(t);
  const extension = f.repos[0];
  const statePath = path.join(f.stateDirectory, 'isolated-state.json');
  const checkpoint = catalogBuildDirectory(statePath);
  const uploads = [];
  let activeScope = false;
  let builds = 0;
  let uploadError;
  const settings = {
    ...f,
    catalogHost: 'catalog.example.invalid',
    execute: async (name, args, options) => {
      if (name !== process.execPath || path.basename(args[0]) !== 'captured-snapshots.mjs') {
        return f.execute(name, args, options);
      }
      for (const { source, snapshot, head } of JSON.parse(args[2])) {
        // The publication test uses fixture-owned independent copies and does
        // not rely on a child Git transport in the lint process.
        fs.cpSync(source, snapshot, { recursive: true });
        git(snapshot, ['checkout', '--detach', head]);
      }
    },
    scopeFactory: async () => {
      activeScope = true;
      return { ...await f.scopeFactory(), close: async () => { activeScope = false; } };
    },
    buildOverride: async repo => {
      if (repo.kind !== 'extension') return f.buildOverride(repo);
      builds++;
      const output = path.join(repo.snapshot, 'dist', 'atlas-extension-stable-validation');
      fs.mkdirSync(output, { recursive: true });
      for (const file of ['manifest.json', 'source.txt']) {
        fs.copyFileSync(path.join(repo.snapshot, file), path.join(output, file));
      }
    },
    publishCatalog: async ({ host, directory, root, revision, version, fingerprint }) => {
      assert.equal(activeScope, false);
      assert.equal(host, settings.catalogHost);
      assert.equal(directory, checkpoint);
      assert.equal(root, extension.root);
      assert.equal(fingerprint, artifactFingerprint(directory));
      uploads.push({ revision, version, fingerprint });
      if (uploadError) throw uploadError;
    },
  };
  const receipt = () => JSON.parse(fs.readFileSync(statePath, 'utf8')).repos[path.resolve(extension.root).toLowerCase()];
  const timingReport = () => JSON.parse(fs.readFileSync(path.join(path.dirname(f.logFile), 'updater-timings.json'), 'utf8'));
  return { settings, extension, uploads, receipt, checkpoint, timingReport, builds: () => builds, setUploadError: value => { uploadError = value; } };
}

test('retries a failed catalog upload using the exact checked build without reopening a build scope', async t => {
  const f = catalogFixture(t);
  f.setUploadError(new Error('synthetic transport error'));
  await assert.rejects(runIsolatedUpdate(f.settings), /synthetic transport error/);
  const pending = f.receipt();
  assert.equal(pending.catalog.pending, true);
  assert.equal(pending.catalog.version, '1.0.0');
  assert.deepEqual(f.uploads, [{ revision: pending.head, version: '1.0.0', fingerprint: pending.artifact }]);
  assert.equal(f.builds(), 1);
  assert.equal(f.timingReport().outcome, 'failed');
  assert.equal(f.timingReport().stages.at(-1).name, 'Extension: publish to catalog');

  f.setUploadError(undefined);
  await runIsolatedUpdate({ ...f.settings, dryRun: true });
  assert.equal(f.uploads.length, 1);
  assert.equal(f.receipt().catalog.pending, true);
  await runIsolatedUpdate({ ...f.settings, scopeFactory: async () => assert.fail('retry rebuilt the extension') });
  assert.deepEqual(f.uploads, [f.uploads[0], f.uploads[0]]);
  assert.equal(f.receipt().catalog.pending, undefined);
  assert.equal(f.builds(), 1);
  assert.equal(fs.existsSync(f.checkpoint), false);
});

test('preserves a release version on a no-bump update and publishes a newly reviewed version', async t => {
  const f = catalogFixture(t);
  await runIsolatedUpdate(f.settings);

  fs.writeFileSync(path.join(f.extension.root, 'source.txt'), 'reviewed change with no version bump');
  git(f.extension.root, ['commit', '-am', 'No-bump change']);
  await runIsolatedUpdate(f.settings);
  assert.equal(f.builds(), 2);
  assert.equal(f.uploads.length, 1);

  fs.writeFileSync(path.join(f.extension.root, 'manifest.json'), '{"version":"1.0.1"}');
  git(f.extension.root, ['commit', '-am', 'Reviewed version bump']);
  await runIsolatedUpdate(f.settings);
  assert.equal(f.builds(), 3);
  assert.equal(f.uploads.length, 2);
  assert.equal(f.uploads[1].version, '1.0.1');
  assert.equal(f.uploads[1].revision, git(f.extension.root, ['rev-parse', 'HEAD']));
  assert.equal(f.receipt().catalog.version, '1.0.1');
});

test('does not upload modified bytes or change destinations while recovering a pending release', async t => {
  const f = catalogFixture(t);
  f.setUploadError(new Error('synthetic transport error'));
  await assert.rejects(runIsolatedUpdate(f.settings), /synthetic transport error/);
  await assert.rejects(runIsolatedUpdate({ ...f.settings, catalogHost: 'different.example.invalid' }), /Restore the configured/);
  fs.writeFileSync(path.join(f.checkpoint, 'source.txt'), 'unverified files');
  await assert.rejects(runIsolatedUpdate(f.settings), /verified Atlas catalog build has changed/);
  assert.equal(f.uploads.length, 1);
  assert.equal(f.builds(), 1);
  assert.equal(f.receipt().catalog.pending, true);
});

test('retains the verified upload across a compile-only replacement of the unpacked output', async t => {
  const f = catalogFixture(t);
  f.setUploadError(new Error('synthetic transport error'));
  await assert.rejects(runIsolatedUpdate(f.settings), /synthetic transport error/);
  fs.writeFileSync(path.join(f.extension.artifact, 'source.txt'), 'new unreviewed files');
  f.setUploadError(undefined);
  await runIsolatedUpdate(f.settings);
  assert.deepEqual(f.uploads, [f.uploads[0], f.uploads[0]]);
  assert.equal(f.receipt().catalog.pending, undefined);
});
