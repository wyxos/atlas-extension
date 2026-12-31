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
  const byUrl = page.getByRole('button', { name: 'This URL', exact: true });
  const byDomain = page.getByRole('button', { name: 'example.com', exact: true });
  const reenable = page.getByRole('button', { name: 'Re-enable Atlas', exact: true });
  const widgets = page.getByRole('group', { name: 'Show widgets' });
  // Checks every toggle, so a change to one type cannot silently change another.
  const showing = async (...names) => {
    for (const name of ['All', 'Image', 'Video', 'Audio']) {
      await widgets.getByRole('button', { name, exact: true, pressed: names.includes(name) }).waitFor();
    }
  };
  const toggle = name => widgets.getByRole('button', { name, exact: true });
  const focused = locator => locator.evaluate(button => button === document.activeElement);
  await byUrl.waitFor();
  assert.equal(await page.locator('.atlas-popup__header').getByText('v1.2.3', { exact: true }).isVisible(), true);
  assert.equal(await byUrl.getAttribute('title'), url);
  assert.equal(await scan.isEnabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth), true);
  assert.notEqual(await byUrl.evaluate(button => globalThis.getComputedStyle(button).transitionDuration), '0s');

  await showing('All', 'Image', 'Video', 'Audio');
  await toggle('Image').focus();
  await page.keyboard.press('Enter');
  await showing('Video', 'Audio');
  assert.equal(await focused(toggle('Image')), true);
  assert.equal(await scan.isEnabled(), true);

  // All shows the rest when some are hidden, then hides everything.
  await toggle('All').focus();
  await page.keyboard.press('Enter');
  await showing('All', 'Image', 'Video', 'Audio');
  assert.equal(await focused(toggle('All')), true);
  await toggle('All').click();
  await showing();
  await toggle('Video').click();
  await showing('Video');
  await toggle('Audio').click();
  await showing('Video', 'Audio');
  await toggle('Image').click();
  await showing('All', 'Image', 'Video', 'Audio');
  await toggle('All').click();
  await showing();

  await byUrl.focus();
  await page.keyboard.press('Enter');
  await page.getByText(`Atlas is disabled on this URL. ${url}`).waitFor();
  assert.equal(await scan.isDisabled(), true);
  assert.equal(await focused(reenable), true);
  assert.equal(await widgets.isVisible(), false);
  await page.keyboard.press('Enter');
  await byUrl.waitFor();
  assert.equal(await scan.isEnabled(), true);
  await showing();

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
  await showing('All', 'Image', 'Video', 'Audio');
  assert.equal(await scan.isEnabled(), true);
});
