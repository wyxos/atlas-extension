import assert from 'node:assert/strict';
import test from 'node:test';
import { expect } from 'playwright/test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('Options saves and applies connection names before and after pairing', async (t) => {
  const atlas = await launchAtlas({
    name: 'connection-name',
    settings: { ...e2eSettings(), desktopUrl: null },
  });
  t.after(() => atlas.close());
  const page = await atlas.openOptions();
  const field = page.getByRole('textbox', { name: 'Connection name' });
  const save = page.getByRole('button', { name: 'Save name', exact: true });

  await expect(field).toHaveValue('Atlas Extension');
  await field.fill('');
  await field.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a connection name.' })).toBeVisible();
  await expect(field).toBeFocused();

  await field.fill('  Studio browser  ');
  await field.press('Enter');
  await expect(field).toHaveValue('Studio browser');
  await expect(save).toBeDisabled();
  await page.reload();
  await expect(field).toHaveValue('Studio browser');
  await atlas.screenshot(page, 'name-before-pairing.png');

  await field.fill('  Editing browser  ');
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unpair', exact: true })).toBeVisible();
  const pairing = atlas.desktop.log.find(entry => entry.method === 'POST' && entry.path === '/v1/pairings');
  assert.equal(pairing.body.client_name, 'Editing browser');

  await expect(field).toHaveValue('Editing browser');
  await field.fill('Review browser');
  assert.notEqual(await field.evaluate(element => globalThis.getComputedStyle(element).transitionDuration), '0s');
  await save.click();
  await expect(save).toBeDisabled();
  const update = atlas.desktop.log.find(entry => entry.method === 'PUT' && entry.path.startsWith('/v1/pairings/'));
  assert.equal(update.body.client_name, 'Review browser');
  assert.equal(update.path, `/v1/pairings/${update.headers['x-atlas-client-id']}`);
  assert.equal(atlas.desktop.log.filter(entry => entry.method === 'POST' && entry.path === '/v1/pairings').length, 1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.reload();
  await expect(field).toHaveValue('Review browser');
  await expect(page.getByRole('button', { name: 'Unpair', exact: true })).toBeVisible();
  assert.equal(await field.evaluate(element => globalThis.getComputedStyle(element).transitionProperty), 'none');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth), true);
  await atlas.screenshot(page, 'name-after-pairing.png');

  const changedInDesktop = await fetch(`${atlas.desktop.origin}${update.path}`, {
    method: 'PUT',
    headers: {
      authorization: update.headers.authorization,
      'x-atlas-client-id': update.headers['x-atlas-client-id'],
      'content-type': 'application/json',
    },
    body: JSON.stringify({ client_name: 'Desktop review browser' }),
  });
  assert.equal(changedInDesktop.ok, true);
  await page.reload();
  await expect(field).toHaveValue('Desktop review browser');
});
