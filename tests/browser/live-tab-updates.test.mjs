import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { before, after, test } from 'node:test';
import { chromium } from 'playwright';
import { buildExtension } from '../../src/release-core.mjs';
import { nestedLinksFixture } from './fixtures/nested-links.mjs';

let root;
let extension;
let fixture;

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-live-tabs-test-'));
  const runtimeId = randomBytes(12).toString('hex');
  fixture = await nestedLinksFixture(runtimeId);
  extension = path.join(root, 'extension');
  const descriptor = path.join(root, 'runtime.json');
  await fs.writeFile(descriptor, JSON.stringify({ version: 1, kind: 'wdio',
    id: runtimeId, root, companionPort: fixture.port }));
  await buildExtension({ channel: 'dev', destination: extension,
    root: path.resolve(import.meta.dirname, '../..'), testRuntime: descriptor });
});

after(async () => {
  await fixture?.close();
  if (root) {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('atlas-live-tabs-test-'));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a background restart after a gallery burst keeps download updates reaching open tabs',
  { timeout: 60_000 }, async t => {
    const { context, open, options } = await launch(t);
    const list = await open('a');
    const file = await open('3');
    const reacted = fixture.nextReaction();
    await file.locator('[data-atlas-asset-badge="true"]').getByRole('button', { name: 'Like', exact: true }).click();
    await reacted;
    const gallery = await open('2');
    const closed = await open('4');
    await gallerySteps(gallery, 10);
    await closed.close();
    await gallerySteps(gallery, 10);

    // The saved list settles on exactly the tabs that are still open.
    await options.waitForFunction(async expected => {
      const { atlasContentInterestsV1: saved } = await globalThis.chrome.storage.session.get('atlasContentInterestsV1');
      const tabs = await globalThis.chrome.tabs.query({ url: `${expected}/*` });
      const ids = values => JSON.stringify(values.sort((left, right) => left - right));
      return saved?.length === 3 && ids(saved.map(({ tabId }) => tabId)) === ids(tabs.map(({ id }) => id));
    }, fixture.origin, { polling: 100, timeout: 10_000 });

    // A new worker resyncs the tabs in its saved list. Only the list page links to page 4.
    const resynced = fixture.nextStatus(body => body.referrer_urls?.includes(`${fixture.origin}/pages/4`));
    await restartWorker(context, options);
    await resynced;
    fixture.push('downloading', 42, { reaction: true });
    await list.locator('#link-3 [role="progressbar"][aria-valuenow="42"]').waitFor({ state: 'attached', timeout: 15_000 });
    await file.getByText('downloading · 42%').waitFor({ timeout: 15_000 });
  });

test('tab counters and open-link badges stay current across tabs, windows, navigation and a background restart',
  { timeout: 60_000 }, async t => {
    const { context, open, options } = await launch(t);
    fixture.resetFile();
    const list = await open('a');
    const other = await open('4');
    await Promise.all([counter(list, '2 / 3'), counter(other, '2 / 3'), badge(list, 4, true)]);

    // Opening and closing a tab reaches every tab without touching them.
    const third = await open('3');
    await Promise.all([list, other, third].map(page => counter(page, '3 / 4')));
    await badge(list, 3, true);

    // In-page navigation moves the badge while the counter stays right.
    await gallerySteps(third, 5);
    await badge(list, 3, false);
    await third.evaluate(() => globalThis.history.replaceState(null, '', '/pages/2'));
    await badge(list, 2, true);
    await Promise.all([list, other, third].map(page => counter(page, '3 / 4')));

    // A reloaded page has a new document that must be told unchanged numbers too.
    await other.reload();
    await counter(other, '3 / 4');

    // Another site's tab changes the total only.
    await third.goto(fixture.origin.replace('127.0.0.1', 'localhost') + '/pages/3');
    await Promise.all([counter(list, '2 / 4'), counter(other, '2 / 4'), counter(third, '1 / 4'), badge(list, 2, false)]);

    // Moving a tab to a new window updates both windows.
    await options.evaluate(async url => {
      const [tab] = await globalThis.chrome.tabs.query({ url });
      await globalThis.chrome.windows.create({ tabId: tab.id });
    }, other.url());
    await Promise.all([counter(list, '1 / 3'), counter(other, '1 / 1'), badge(list, 4, true)]);

    await restartWorker(context, options);
    const fourth = await open('3');
    await badge(list, 3, true);
    await fourth.close();
    await badge(list, 3, false);
    await third.close();
    await counter(list, '1 / 2');
  });

test('only a link that opens another tab asks about a page that is already open',
  { timeout: 60_000 }, async t => {
    const { open } = await launch(t);
    fixture.resetFile();
    const list = await open('a');
    await open('4');
    await badge(list, 4, true);
    const prompt = list.getByText('Referrer already open', { exact: true });

    await list.locator('#link-4 img').click();
    await prompt.waitFor({ timeout: 10_000 });
    await list.getByRole('button', { name: 'Cancel', exact: true }).click();
    await prompt.waitFor({ state: 'detached', timeout: 10_000 });

    // The same link without a new-tab target simply navigates this tab.
    await list.locator('#link-4').evaluate(link => link.removeAttribute('target'));
    await followsLink(list, '#link-4');
    assert.equal(list.url(), `${fixture.origin}/pages/4`);

    // That page is now open in two tabs, and its link to itself still just reloads it.
    await counter(list, '2 / 3');
    await list.evaluate(() => {
      const home = Object.assign(globalThis.document.createElement('a'), { id: 'home', href: globalThis.location.href, textContent: 'Home' });
      globalThis.document.body.prepend(home);
    });
    await followsLink(list, '#home');
  });

async function followsLink(page, selector) {
  await Promise.all([page.waitForEvent('domcontentloaded', { timeout: 10_000 }), page.locator(selector).click()]);
}

async function counter(page, text) {
  await page.locator('#atlas-extension-tab-counter').getByText(text, { exact: true }).waitFor({ timeout: 10_000 });
}

async function badge(page, link, present) {
  await page.locator(`#link-${link}`).getByLabel('Open in another tab').first()
    .waitFor({ state: present ? 'attached' : 'detached', timeout: 10_000 });
}

async function launch(t) {
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
    viewport: { width: 1280, height: 850 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const options = context.pages()[0] ?? await context.newPage();
  await options.goto(`chrome-extension://${new URL(worker.url()).hostname}/options.html`);
  const connected = fixture.connected();
  assert.equal((await options.evaluate(() => globalThis.chrome.runtime.sendMessage({
    type: 'atlas-extension.desktop.pair',
  }))).ok, true);
  await connected;
  const open = async name => {
    const page = await context.newPage();
    await page.goto(`${fixture.origin}/pages/${name}`);
    await page.locator('#atlas-extension-tab-counter').waitFor({ state: 'attached' });
    return page;
  };
  return { context, open, options };
}

// Chrome stops an idle background worker; the next message starts a new one,
// which opens its own Desktop connection.
async function restartWorker(context, options) {
  const session = await context.newCDPSession(options);
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  await fixture.disconnected();
  await options.evaluate(() => globalThis.chrome.runtime.sendMessage({ type: 'atlas-extension.open-referrer-counts', referrerUrls: [] }));
  await fixture.connected();
}

function gallerySteps(page, count) {
  return page.evaluate(async steps => {
    for (let step = 1; step <= steps; step += 1) {
      globalThis.history.replaceState(null, '', `?file=${step}`);
      await new Promise(resolve => globalThis.setTimeout(resolve, 50));
    }
  }, count);
}
