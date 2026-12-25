import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

test('the popup captures the committed URL and Options can remove the rule', { timeout: 30_000 }, async t => {
  const server = await createServer({
    root: path.resolve(import.meta.dirname, '../..'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  t.after(() => server.close());
  await server.listen();

  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const url = 'https://media.example.com/gallery/42?version=3#preview';
  await page.addInitScript(({ url }) => {
    const listeners = new Set();
    globalThis.chrome = {
      runtime: { getManifest: () => ({ version: '1.2.3' }), sendMessage(_message, reply) { reply({ ok: true, payload: {} }); } },
      tabs: { query(_query, reply) { reply([{ id: 6, url, pendingUrl: 'https://other.example/' }]); } },
      storage: {
        onChanged: {
          addListener(listener) { listeners.add(listener); },
          removeListener(listener) { listeners.delete(listener); },
        },
        local: {
          async get(key) {
            return { [key]: JSON.parse(globalThis.localStorage.getItem(key)) };
          },
          async set(values) {
            const changes = {};
            for (const [key, newValue] of Object.entries(values)) {
              globalThis.localStorage.setItem(key, JSON.stringify(newValue));
              changes[key] = { newValue };
            }
            for (const listener of listeners) listener(changes, 'local');
          },
        },
      },
    };
  }, { url });

  await page.goto(`${origin}/popup.html`);
  const scan = page.getByRole('button', { name: 'Scan', exact: true });
  const byUrl = page.getByRole('button', { name: /Disable on this URL/ });
  const byDomain = page.getByRole('button', { name: /Disable on this domain/ });
  const reenable = page.getByRole('button', { name: 'Re-enable Atlas', exact: true });
  const hideImages = page.getByRole('button', { name: 'Hide image widgets on this page', exact: true });
  const showImages = page.getByRole('button', { name: 'Show image widgets on this page', exact: true });
  await byUrl.waitFor();
  assert.equal(await page.locator('.atlas-popup__header').getByText('v1.2.3', { exact: true }).isVisible(), true);
  assert.match(await byUrl.innerText(), /media\.example\.com\/gallery\/42\?version=3#preview/);
  assert.match(await byDomain.innerText(), /example\.com/);
  assert.equal(await scan.isEnabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth), true);
  assert.notEqual(await byUrl.evaluate(button => globalThis.getComputedStyle(button).transitionDuration), '0s');

  await hideImages.focus();
  await page.keyboard.press('Enter');
  await showImages.waitFor();
  assert.equal(await showImages.evaluate(button => button === document.activeElement), true);
  assert.equal(await scan.isEnabled(), true);

  const toggle = name => page.getByRole('button', { name: `${name} widgets on this page`, exact: true });
  await toggle('Hide media').focus();
  await page.keyboard.press('Enter');
  await toggle('Show media').waitFor();
  assert.equal(await toggle('Show media').evaluate(button => button === document.activeElement), true);
  await toggle('Show image').waitFor();
  await toggle('Show video').click();
  await toggle('Hide video').waitFor();
  await toggle('Hide media').waitFor();
  await toggle('Show image').waitFor();
  await toggle('Hide video').click();
  await toggle('Show audio').click();
  await toggle('Hide audio').waitFor();
  await toggle('Hide media').waitFor();
  await toggle('Hide audio').click();
  await toggle('Show media').click();
  await toggle('Hide audio').waitFor();
  await toggle('Hide image').waitFor();
  await toggle('Hide video').waitFor();
  await toggle('Hide media').click();
  await toggle('Show media').waitFor();

  await byUrl.focus();
  await page.keyboard.press('Enter');
  await page.getByText(`Atlas is disabled on this URL. ${url}`).waitFor();
  assert.equal(await scan.isDisabled(), true);
  assert.equal(await reenable.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Enter');
  await byUrl.waitFor();
  assert.equal(await scan.isEnabled(), true);
  await showImages.waitFor();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await byDomain.evaluate(button => globalThis.getComputedStyle(button).transitionDuration), '0s');
  await byDomain.click();
  await page.getByText('Atlas is disabled on this domain. example.com').waitFor();
  assert.equal(await scan.isDisabled(), true);

  await page.goto(`${origin}/options.html`);
  await page.getByText('Domain and subdomains').waitFor();
  await page.getByRole('button', { name: 'Re-enable Atlas for example.com' }).click();
  await page.getByRole('button', { name: `Show image widgets for ${url}` }).click();
  await page.getByRole('button', { name: `Show video widgets for ${url}` }).click();
  await page.getByRole('button', { name: `Show audio widgets for ${url}` }).click();
  await page.getByText('Use the Atlas toolbar popup to disable Atlas on a URL or domain, or hide image, video or audio widgets on a page.').waitFor();
  await page.goto(`${origin}/popup.html`);
  await byUrl.waitFor();
  await hideImages.waitFor();
  assert.equal(await scan.isEnabled(), true);
});
