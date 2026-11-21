import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vue from '@vitejs/plugin-vue';
import { chromium } from 'playwright';
import { createServer } from 'vite';

test('Widget options saves Batch mode for its provider and reports failures in the dialog', { timeout: 30_000 }, async t => {
  const server = await createServer({
    root: path.resolve(import.meta.dirname, '../..'),
    configFile: false,
    plugins: [vue(), {
      name: 'widget-batch-fixture',
      configureServer(vite) {
        vite.middlewares.use('/widget-batch-fixture', (_request, response) => {
          response.writeHead(200, { 'Content-Type': 'text/html' });
          response.end('<!doctype html><html><head><title>Widget batch fixture</title></head><body></body></html>');
        });
      },
    }],
    optimizeDeps: { entries: ['src/content/overlay-controller.js'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  t.after(() => server.close());
  await server.listen();

  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  const { port } = server.httpServer.address();
  await page.goto(`http://127.0.0.1:${port}/widget-batch-fixture`);
  await page.evaluate(async () => {
    const { createAssetOverlay } = await import('/src/content/overlay-controller.js');
    const { createOverlayRoot } = await import('/src/content/overlay-host.js');
    const { createBadgePresentation } = await import('/src/content/badge-model.js');
    const { createBatchProviderState } = await import('/src/content/batch-provider-state.js');
    const { desktopCapabilities, desktopConnectionStorageKey } = await import('/src/shared/desktop-capabilities.js');
    const badges = ['first', 'second', 'ordinary', 'unsupported'];
    const provider = 'fixture-gallery';
    const contexts = new Map([['first', { provider }], ['second', { provider }]]);
    const events = [];
    let finishSave;
    const overlay = createAssetOverlay(createOverlayRoot(document, 'fixture-overlay'), {
      async onBatchToggle(event) {
        events.push(event);
        await batch.changeProvider(contexts.get(event.id).provider, event.checked);
      },
    });
    function updateBadge(id, state) {
      const source = new URL(`/${id}.png`, window.location.href).href;
      overlay.upsertBadge(id, createBadgePresentation({ source, type: 'image' }, null, 4, {
        closeTab: { available: true, supported: true, mode: 'off' }, ...state,
      }, {
        badgeStyle: { display: 'flex', left: '50%', top: `${100 + badges.indexOf(id) * 110}px` },
      }));
    }
    const batch = createBatchProviderState({
      getContextsById: () => contexts,
      onBadgeState: updateBadge,
      storage: { async get(key) {
        return key === desktopConnectionStorageKey
          ? { [key]: { capabilities: [desktopCapabilities.batchProviderPreference] } }
          : {};
      } },
      savePreference: ({ enabled }) => new Promise((resolve, reject) => {
        finishSave = (fail) => {
          if (fail) reject({ code: 'DESKTOP_OFFLINE' });
          else resolve({ enabled });
        };
      }),
    });
    await batch.initialize();
    updateBadge('ordinary', {});
    updateBadge('unsupported', { batch: {
      available: true, checked: false, supported: false, unsupportedMessage: 'Update Atlas Desktop to change batch mode.',
    } });
    globalThis.atlasBatchFixture = { events, finish: (fail) => finishSave(fail) };
  });

  const dialog = page.getByRole('dialog', { name: 'Widget options' });
  const checkbox = dialog.getByRole('checkbox', { name: 'Batch mode' });
  async function openOptions(id) {
    const badge = page.locator(`[data-atlas-asset-source$="/${id}.png"]`);
    assert.equal(await badge.getByRole('checkbox').count(), 0);
    await badge.getByRole('button', { name: 'Widget options' }).click();
    await dialog.waitFor({ state: 'visible' });
  }
  async function closeOptions() {
    await dialog.getByRole('button', { name: 'Close widget options' }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  const saved = dialog.locator('input[type="checkbox"]:not([aria-disabled])');
  await openOptions('first');
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.press('Space');
  assert.equal(await checkbox.isDisabled(), true);
  await checkbox.evaluate(input => input.click());
  assert.deepEqual(await page.evaluate(() => globalThis.atlasBatchFixture.events), [{ id: 'first', checked: true }]);
  await page.evaluate(() => globalThis.atlasBatchFixture.finish(false));
  await saved.waitFor();
  assert.equal(await checkbox.isChecked(), true);
  await closeOptions();

  await openOptions('second');
  assert.equal(await checkbox.isChecked(), true);
  const panel = await dialog.boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 360);
  if (process.env.ATLAS_BROWSER_ARTIFACT_DIR) {
    await page.locator('dialog[data-atlas-widget-settings]').evaluate(async modal => {
      void modal.offsetHeight;
      await Promise.allSettled(modal.getAnimations().map(animation => animation.finished));
    });
    await fs.mkdir(process.env.ATLAS_BROWSER_ARTIFACT_DIR, { recursive: true });
    await dialog.screenshot({ path: path.join(process.env.ATLAS_BROWSER_ARTIFACT_DIR, 'widget-batch-options.png') });
  }
  await checkbox.press('Space');
  await page.evaluate(() => globalThis.atlasBatchFixture.finish(true));
  await dialog.getByRole('status').filter({ hasText: 'Atlas Desktop is offline. Batch mode was not saved.' }).waitFor();
  assert.equal(await checkbox.isChecked(), true);
  assert.ok(await checkbox.evaluate(input => input.getRootNode().activeElement === input));
  await closeOptions();

  await openOptions('ordinary');
  assert.equal(await checkbox.count(), 0);
  await closeOptions();
  await openOptions('unsupported');
  assert.equal(await checkbox.isDisabled(), true);
  await dialog.getByRole('status').filter({ hasText: 'Update Atlas Desktop to change batch mode.' }).waitFor();
});
