import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { reloadUnpacked, verifyReload } from '../../scripts/reload-unpacked.mjs';

for (const [channel, port] of [['dev', 17420], ['stable', 37420]]) {
  test(`reload targets only the ${channel} bridge and verifies its receipt`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-verify-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const state = path.join(root, 'AtlasBuild');
    const version = '4.6.0';
    fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ name: 'Atlas Extension', version }));
    fs.writeFileSync(path.join(root, 'atlas-desktop-compatibility.json'), JSON.stringify({ channel }));
    for (const outcome of ['success', 'starting', 'closed', 'wrong-version', 'wrong-copy', 'timeout', 'offline']) {
      const waits = [];
      const request = async (url, options) => {
        assert.equal(url, `http://127.0.0.1:${port}/internal/extension-reload`);
        assert.equal(options.method, 'POST');
        assert.equal(options.redirect, 'error');
        const id = options.headers['x-atlas-reload'];
        assert.equal(fs.readFileSync(path.join(state, `reload-${id}.request`), 'utf8'), id);
        const marker = JSON.parse(fs.readFileSync(path.join(root, `atlas-reload-${id}.json`), 'utf8'));
        assert.equal(marker.channel, channel);
        assert.equal(marker.version, version);
        assert.equal(marker.requestId, id);
        assert.notEqual(marker.proof, id);
        assert.ok(!JSON.stringify(options).includes(marker.proof));
        if (outcome === 'closed' || (outcome === 'starting' && waits.length < 2)) {
          throw new Error('refused', { cause: { code: 'ECONNREFUSED' } });
        }
        if (outcome === 'offline') throw new Error('offline');
        if (outcome === 'timeout') return { ok: false, status: 504 };
        return { ok: true, json: () => ({
          version: outcome === 'wrong-version' ? '4.5.1' : version,
          proof: outcome === 'wrong-copy' ? id : marker.proof,
        }) };
      };
      const result = verifyReload(root, channel, version, { state, request, wait: ms => waits.push(ms) });
      if (outcome === 'success' || outcome === 'starting') await result;
      else await assert.rejects(result, /refused|offline|504|did not confirm/);
      assert.deepEqual(waits, outcome === 'starting' ? [500, 1000] : outcome === 'closed' ? [500, 1000, 2000, 4000, 8000] : []);
      assert.deepEqual(fs.readdirSync(state), []);
      assert.equal(fs.readdirSync(root).length, 3);
    }
  });
}

test('a Dev reload that Atlas Dev missed is noted until one succeeds', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-missed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const state = path.join(root, 'AtlasBuild');
  const note = path.join(state, 'missed-reload-dev.json');
  const version = '4.9.0';
  const copies = ['first', 'second', 'stable'].map(name => {
    const folder = path.join(root, name);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ name: 'Atlas Extension', version }));
    fs.writeFileSync(path.join(folder, 'atlas-desktop-compatibility.json'),
      JSON.stringify({ channel: name === 'stable' ? 'stable' : 'dev' }));
    return folder;
  });
  const [first, second, stable] = copies;
  const warnings = [];
  t.mock.method(console, 'warn', message => warnings.push(message));
  t.mock.method(console, 'log', () => {});
  const closed = { state, wait: async () => {}, request: async () => {
    throw new Error('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  } };
  const folders = () => JSON.parse(fs.readFileSync(note, 'utf8')).folders;

  assert.equal(await reloadUnpacked(stable, 'stable', version, closed), false);
  assert.equal(fs.existsSync(note), false);
  for (const folder of [first, first, second]) await reloadUnpacked(folder, 'dev', version, closed);
  assert.deepEqual(folders(), [first, second]);
  assert.match(warnings.at(-1), /Atlas Dev is closed.*next time Atlas Dev starts/);

  const open = folder => ({ state, request: async (_url, options) => {
    const id = options.headers['x-atlas-reload'];
    const { proof } = JSON.parse(fs.readFileSync(path.join(folder, `atlas-reload-${id}.json`), 'utf8'));
    return { ok: true, json: () => ({ version, proof }) };
  } });
  assert.equal(await reloadUnpacked(first, 'dev', version, open(first)), true);
  assert.deepEqual(folders(), [second]);
  assert.equal(await reloadUnpacked(second, 'dev', version, open(second)), true);
  assert.equal(fs.existsSync(note), false);
});
