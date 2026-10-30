import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../../scripts/smart-rebuild/repository.mjs';
import { command } from '../../scripts/smart-rebuild/isolated.mjs';

export function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-repair-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const logFile = path.join(root, 'diagnostics', 'build-latest.log');
  fs.mkdirSync(path.dirname(logFile));
  const repos = ['extension', 'desktop'].map(kind => {
    const directory = path.join(root, kind);
    fs.mkdirSync(directory);
    git(directory, ['init', '-b', 'main']);
    git(directory, ['config', 'user.name', 'Test']);
    git(directory, ['config', 'user.email', 'test@example.invalid']);
    fs.writeFileSync(path.join(directory, '.gitignore'), 'dist/\nnode_modules/\n.cache/\n');
    fs.writeFileSync(path.join(directory, 'source.txt'), 'broken');
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version: '1.0.0', scripts: { check: 'node test.mjs' } }));
    const manifest = kind === 'desktop' ? 'src-tauri/tauri.conf.json' : 'manifest.json';
    fs.mkdirSync(path.dirname(path.join(directory, manifest)), { recursive: true });
    fs.writeFileSync(path.join(directory, manifest), '{"version":"1.0.0"}');
    git(directory, ['add', '.']);
    git(directory, ['commit', '-m', 'initial']);
    return { kind, name: kind, root: directory, artifact: path.join(root, 'outputs', kind) };
  });
  return { root, repos, logFile, stateDirectory: path.join(root, 'state'), log: () => {},
    // A fixture scope owns its diagnostics, including retained repair patches.
    scopeFactory: async () => ({ environment: { CARGO_TARGET_DIR: path.join(root, 'target'), ATLAS_BUILD_LOG: logFile }, close: async () => {} }),
    execute: (name, args, options) => (name === 'git' || name === process.execPath) ? command(name, args, options) : Promise.resolve(),
    buildOverride: async repo => {
      const output = repo.kind === 'extension'
        ? path.join(repo.snapshot, 'dist', 'atlas-extension-stable-validation') : path.dirname(repo.artifact);
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(repo.kind === 'extension' ? path.join(output, 'manifest.json') : repo.artifact, 'verified fixture');
    } };
}

