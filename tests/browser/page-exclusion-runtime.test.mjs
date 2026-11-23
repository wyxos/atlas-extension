import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { buildExtension } from '../../src/release-core.mjs';
import { pageExclusionsKey } from '../../src/shared/page-exclusions.js';

test('installed extension deactivates and resumes page hooks on rule changes and SPA navigation', { timeout: 90_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-page-exclusion-runtime-'));
  const extension = path.join(root, 'extension');
  const server = http.createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Atlas exclusion fixture</title><p>Example page</p>');
  });
  let context;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await buildExtension({ channel: 'dev', destination: extension, root: path.resolve(import.meta.dirname, '../..') });
    context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(() => {
      globalThis.fixtureEvents = [];
      globalThis.chrome.runtime.onMessage.addListener((message, sender) => {
        globalThis.fixtureEvents.push([message.type, sender?.url, sender?.tab?.url, message.currentUrl]);
      });
      globalThis.chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
        globalThis.fixtureEvents.push(['history', details.url, details.documentId]);
      });
    });
    const setRules = rules => worker.evaluate(
      ([key, value]) => globalThis.chrome.storage.local.set({ [key]: value }), [pageExclusionsKey, rules],
    );
    const blockedUrl = `${origin}/blocked?variant=1#item`;
    await setRules([{ scope: 'url', value: blockedUrl }]);
    const page = await context.newPage();
    const sibling = await context.newPage();
    await page.goto(blockedUrl);
    await sibling.goto(`${origin}/other`);
    const hasFetchInstrumentation = (tab, enabled) =>
      tab.waitForFunction(value => !Function.prototype.toString.call(globalThis.fetch).includes('[native code]') === value,
        enabled, { timeout: 6000 });
    const counter = tab => tab.locator('#atlas-extension-tab-counter');
    await hasFetchInstrumentation(sibling, true);
    await counter(sibling).waitFor({ state: 'visible' });
    await hasFetchInstrumentation(page, false);
    assert.equal(await counter(page).count(), 0);
    await page.bringToFront();
    await page.evaluate(() => {
      globalThis.atlasFixtureDocumentMarker = true;
      globalThis.history.pushState(null, '', '/other');
    });
    await hasFetchInstrumentation(page, true);
    await counter(page).waitFor({ state: 'visible', timeout: 5000 }).catch(async () => {
      const events = await worker.evaluate(() => globalThis.fixtureEvents);
      const state = await page.evaluate(() => ({
        visibility: globalThis.document.visibilityState,
        props: globalThis.document.querySelector('#atlas-extension-tab-counter')?.style.cssText,
      }));
      assert.fail(JSON.stringify({ events, state }));
    });
    await page.evaluate(url => globalThis.history.pushState(null, '', url), blockedUrl);
    await hasFetchInstrumentation(page, false);
    await counter(page).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => globalThis.atlasFixtureDocumentMarker), true);
    await hasFetchInstrumentation(sibling, true);

    await setRules([{ scope: 'domain', value: '127.0.0.1' }]);
    await hasFetchInstrumentation(page, false);
    await hasFetchInstrumentation(sibling, false);
    await counter(sibling).waitFor({ state: 'detached' });
    await setRules([]);
    await hasFetchInstrumentation(page, true);
    await hasFetchInstrumentation(sibling, true);
    await sibling.bringToFront();
    await counter(sibling).waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => globalThis.atlasFixtureDocumentMarker), true);
  } finally {
    await context?.close();
    await new Promise(resolve => server.close(resolve));
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('atlas-page-exclusion-runtime-'));
    await fs.rm(root, { recursive: true, force: true });
  }
});
