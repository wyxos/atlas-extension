import assert from 'node:assert/strict';
import { test } from 'node:test';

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

async function openTab(atlas, name) {
  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url(`/pages/about.html?tab=${name}`));
  return page;
}
