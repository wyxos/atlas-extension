import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildExtension } from '../../src/release-core.mjs';
import { verifyReload } from '../../scripts/reload-unpacked.mjs';
import { nestedLinksFixture } from './fixtures/nested-links.mjs';

test('reloads an unpacked extension, confirms the new worker and leaves the tab intact',
  { timeout: 120_000 }, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-reload-'));
    const id = randomBytes(12).toString('hex');
    const fixture = await nestedLinksFixture(id);
    let browser;
    t.after(async () => {
      await browser?.close();
      await fixture.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const extension = path.join(root, 'extension');
    const descriptor = path.join(root, 'runtime.json');
    await fs.writeFile(descriptor, JSON.stringify({ version: 1, kind: 'wdio', id, root, companionPort: fixture.port }));
    await buildExtension({ channel: 'dev', destination: extension,
      root: path.resolve(import.meta.dirname, '../..'), testRuntime: descriptor });
    browser = await chromium.launchPersistentContext(path.join(root, 'profile'), {
      channel: 'chromium', headless: true, ignoreDefaultArgs: ['--disable-extensions'],
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
    // Unpacked extensions must be allowed to reload in this fresh test profile.
    const settings = await browser.newPage();
    await settings.goto('chrome://extensions');
    const toggle = settings.locator('extensions-toolbar #devMode');
    if (await toggle.getAttribute('aria-pressed') !== 'true' && !(await toggle.evaluate(el => el.checked))) await toggle.click();
    await settings.close();
    const options = await browser.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).hostname}/options.html`);
    assert.equal((await options.evaluate(() => globalThis.chrome.runtime.sendMessage({
      type: 'atlas-extension.desktop.pair',
    }))).ok, true);
    await fixture.connected();
    await options.close();
    const page = await browser.newPage();
    await page.goto(`${fixture.origin}/pages/a`);
    await page.evaluate(() => { globalThis.originalDocument = true; });
    const file = path.join(extension, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
    manifest.version = '999.1.2';
    await fs.writeFile(file, JSON.stringify(manifest));
    // The second rebuild exercises a Dev update without a version bump.
    for (let index = 0; index < 2; index++) {
      await verifyReload(extension, 'dev', manifest.version, {
        state: path.join(root, 'AtlasBuild'),
        request: async (_, { headers, signal }) => {
          const receipt = await fixture.reloadExtension(headers['x-atlas-reload'], signal);
          return { ok: true, json: () => receipt };
        },
      });
      assert.equal(await page.evaluate(() => globalThis.originalDocument), true);
    }
  });
