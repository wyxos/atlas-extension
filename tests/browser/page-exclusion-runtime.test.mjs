import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { buildExtension } from '../../src/release-core.mjs';
import { pageExclusionsKey, widgetExclusionScopes } from '../../src/shared/page-exclusions.js';

test('installed extension deactivates and resumes page hooks on rule changes and SPA navigation', { timeout: 90_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-page-exclusion-runtime-'));
  const extension = path.join(root, 'extension');
  const server = http.createServer((request, response) => {
    if (request.url === '/poster.svg') {
      response.writeHead(200, { 'content-type': 'image/svg+xml' });
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="navy"/></svg>');
      return;
    }
    if (['/fixture.mp4', '/fixture.mp3'].includes(request.url)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><title>Atlas exclusion fixture</title>
      <main style="position:relative; width:480px; height:320px">
        <img src="/poster.svg" width="480" height="320" alt="Video poster">
        <div style="position:absolute; inset:0"><video src="/fixture.mp4" preload="none" controls width="480" height="320"></video></div>
      </main>
      <audio src="/fixture.mp3" preload="none" controls style="display:block; width:480px; height:54px"></audio>`);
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

    await page.bringToFront();
    const imageBadge = tab => tab.locator('[data-atlas-asset-badge][data-atlas-asset-source$="/poster.svg"]');
    const videoBadge = page.locator('[data-atlas-asset-badge][data-atlas-asset-source$="/fixture.mp4"]');
    await imageBadge(page).waitFor({ state: 'visible' });
    await videoBadge.waitFor({ state: 'visible' });
    await videoBadge.evaluate(badge => { badge.dataset.fixtureMarker = 'original'; });
    await setRules([{ scope: widgetExclusionScopes.image, value: blockedUrl }]);
    await imageBadge(page).waitFor({ state: 'detached' });
    await videoBadge.getByRole('button', { name: 'Like', exact: true }).click({ trial: true, timeout: 5000 });
    assert.equal(await videoBadge.getAttribute('data-fixture-marker'), 'original');
    assert.equal(await page.locator('img').isVisible(), true);
    assert.equal(await imageBadge(sibling).count(), 1);
    await hasFetchInstrumentation(page, true);

    await page.evaluate(() => globalThis.history.pushState(null, '', '/other'));
    await imageBadge(page).waitFor({ state: 'visible' });
    await page.evaluate(url => globalThis.history.pushState(null, '', url), blockedUrl);
    await imageBadge(page).waitFor({ state: 'detached' });
    const audioBadge = page.locator('[data-atlas-asset-badge][data-atlas-asset-source$="/fixture.mp3"]');
    await audioBadge.waitFor({ state: 'visible' });
    await setRules([{ scope: widgetExclusionScopes.video, value: blockedUrl }]);
    await videoBadge.waitFor({ state: 'detached' });
    await imageBadge(page).waitFor({ state: 'visible' });
    assert.equal(await audioBadge.isVisible(), true);
    await setRules([{ scope: widgetExclusionScopes.audio, value: blockedUrl }]);
    await audioBadge.waitFor({ state: 'detached' });
    await videoBadge.waitFor({ state: 'visible' });
    assert.equal(await imageBadge(page).isVisible(), true);
    await setRules(Object.values(widgetExclusionScopes).map(scope => ({ scope, value: blockedUrl })));
    await imageBadge(page).waitFor({ state: 'detached' });
    await videoBadge.waitFor({ state: 'detached' });
    assert.equal(await audioBadge.count(), 0);
    assert.equal(await page.locator('audio').isVisible(), true);
    assert.equal(await page.locator('video').isVisible(), true);
    await setRules([]);
    await imageBadge(page).waitFor({ state: 'visible' });
    await videoBadge.waitFor({ state: 'visible' });
    await audioBadge.waitFor({ state: 'visible' });
  } finally {
    await context?.close();
    await new Promise(resolve => server.close(resolve));
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('atlas-page-exclusion-runtime-'));
    await fs.rm(root, { recursive: true, force: true });
  }
});
