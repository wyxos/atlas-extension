import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadNextTabsBatchStorageKey } from '../../src/shared/load-next-tabs-messages.js';
import { launchAtlas } from './harness/atlas.mjs';

test('the popup saves the delay and spaces real background tab reloads', async (t) => {
  const atlas = await launchAtlas({ name: 'load-next-tabs', viewport: { width: 300, height: 600 } });
  t.after(() => atlas.close());

  const initialPopup = await atlas.openPopup();
  const delay = initialPopup.getByRole('spinbutton', { name: 'Delay between tabs (s)' });
  assert.equal(await delay.inputValue(), '2');
  await delay.fill('2.8');
  await delay.press('Tab');
  await initialPopup.waitForFunction(async () => {
    const { atlasExtensionLoadNextTabsDelaySeconds } = await globalThis.chrome.storage.local.get('atlasExtensionLoadNextTabsDelaySeconds');
    return atlasExtensionLoadNextTabsDelaySeconds === 2.8;
  });
  await initialPopup.close();

  const popup = await atlas.openPopup();
  const restoredDelay = popup.getByRole('spinbutton', { name: 'Delay between tabs (s)' });
  await popup.waitForFunction(() => document.querySelector('#atlas-popup-load-next-tabs-delay').value === '2.8');
  await popup.getByRole('textbox', { name: 'Tabs to load' }).fill('2');
  await restoredDelay.focus();
  await atlas.screenshot(popup, 'screenshots/load-next-tabs.png');

  const origin = await openTab(atlas, 'active');
  const first = await openTab(atlas, 'first');
  const second = await openTab(atlas, 'second');
  const afterBatch = await openTab(atlas, 'after');
  const reloads = [];
  for (const page of [origin, first, second, afterBatch]) {
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.url() === page.url()) {
        reloads.push(request);
      }
    });
  }

  await origin.bringToFront();
  const activeUrl = () => popup.evaluate(async () => {
    const [active] = await globalThis.chrome.tabs.query({ active: true, currentWindow: true });
    return active?.url;
  });
  assert.equal(await activeUrl(), origin.url());
  await popup.getByRole('button', { name: 'Load next tabs' }).evaluate((button) => button.click());
  await popup.getByRole('status').filter({ hasText: /^Reloaded 2 tabs$/ }).waitFor();
  assert.deepEqual(reloads.map((request) => request.url()), [first.url(), second.url()]);
  await Promise.all(reloads.map((request) => request.response()));
  const elapsed = reloads[1].timing().startTime - reloads[0].timing().startTime;
  assert.ok(elapsed >= 2500, `Reloads were ${elapsed} ms apart, expected about 2800 ms`);
  assert.equal(await activeUrl(), origin.url());
});

test('saves a two-minute delay and can stop the scheduled reload after reopening the popup', async (t) => {
  const atlas = await launchAtlas({ name: 'load-next-tabs-long-delay', viewport: { width: 300, height: 600 } });
  t.after(() => atlas.close());
  const popup = await atlas.openPopup();
  const delay = popup.getByRole('spinbutton', { name: 'Delay between tabs (s)' });
  const start = popup.getByRole('button', { name: 'Load next tabs' });
  await start.waitFor();
  assert.equal(await delay.getAttribute('max'), '120');
  await delay.fill('121');
  await delay.press('Tab');
  assert.equal(await delay.inputValue(), '120');
  await popup.waitForFunction(async () => {
    const stored = await globalThis.chrome.storage.local.get('atlasExtensionLoadNextTabsDelaySeconds');
    return stored.atlasExtensionLoadNextTabsDelaySeconds === 120;
  });
  await popup.getByRole('textbox', { name: 'Tabs to load' }).fill('2');

  const origin = await openTab(atlas, 'active');
  const first = await openTab(atlas, 'first');
  const second = await openTab(atlas, 'second');
  let secondReloads = 0;
  second.on('request', (request) => { if (request.isNavigationRequest()) secondReloads += 1; });
  await origin.bringToFront();
  const firstReload = first.waitForEvent('request', request => request.isNavigationRequest());
  await start.evaluate((button) => button.click());
  await firstReload;
  await popup.getByRole('status').filter({ hasText: /^Reloaded 1 of 2 tabs$/ }).waitFor();

  const windowId = await popup.evaluate(async () => (await globalThis.chrome.windows.getCurrent()).id);
  const batch = await popup.evaluate(async (key) => (await globalThis.chrome.storage.session.get(key))[key],
    loadNextTabsBatchStorageKey(windowId));
  const alarm = await popup.evaluate((id) => globalThis.chrome.alarms.get(`atlas-load-next-tabs:${id}`), windowId);
  assert.equal(batch.delayMs, 120_000);
  assert.equal(alarm.scheduledTime, batch.nextAt);
  assert.ok(alarm.scheduledTime - Date.now() > 110_000);
  assert.equal(secondReloads, 0);
  await popup.close();

  const reopened = await atlas.openPopup();
  const stop = reopened.getByRole('button', { name: 'Stop loading tabs' });
  await stop.waitFor();
  await reopened.getByRole('status').filter({ hasText: /^Reloaded 1 of 2 tabs$/ }).waitFor();
  await reopened.waitForFunction(() => document.querySelector('#atlas-popup-load-next-tabs-delay').value === '120');
  assert.equal(await reopened.getByRole('button', { name: 'Copy open links' }).isEnabled(), true);
  await atlas.screenshot(reopened, 'screenshots/load-next-tabs-long-delay.png');
  await reopened.emulateMedia({ reducedMotion: 'reduce' });
  await stop.click();
  await reopened.getByRole('status').filter({ hasText: /^Stopped after reloading 1 of 2 tabs$/ }).waitFor();
  await reopened.waitForFunction(async (id) => !await globalThis.chrome.alarms.get(`atlas-load-next-tabs:${id}`), windowId);
  assert.equal(secondReloads, 0);
});

async function openTab(atlas, name) {
  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url(`/pages/about.html?tab=${name}`));
  return page;
}
