import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getHiddenWidgetTypes, setPageExclusions, widgetExclusionScopes,
  findPageExclusion, getExclusionDomain, normalizeExclusionUrl, loadPageExclusions,
  observePageExclusions, pageExclusionsKey, setPageExclusion,
} from '../src/shared/page-exclusions.js';

test('exact URL rules keep paths, query strings, and hash routes distinct', () => {
  const rule = { scope: 'url', value: 'https://example.com/?page=1#one' };
  assert.equal(normalizeExclusionUrl('https://EXAMPLE.com:443/?page=1#one'), rule.value);
  assert.equal(findPageExclusion([rule], rule.value), rule);
  for (const url of ['https://example.com/', 'https://example.com/gallery', 'https://example.com/?page=2#one',
    'https://example.com/?page=1#two', 'http://example.com/?page=1#one']) {
    assert.equal(findPageExclusion([rule], url), null);
  }
  assert.equal(normalizeExclusionUrl('brave://extensions'), null);
  assert.equal(normalizeExclusionUrl('https://user:password@example.com/'), null);
});

test('domain rules use registrable domains and include actual subdomains only', () => {
  assert.equal(getExclusionDomain('https://media.example.co.uk/view'), 'example.co.uk');
  assert.equal(getExclusionDomain('https://media.account.github.io/view'), 'account.github.io');
  assert.equal(getExclusionDomain('http://localhost:8080/'), 'localhost');
  assert.equal(getExclusionDomain('http://[::1]:8080/'), '[::1]');
  const domain = { scope: 'domain', value: 'example.com' };
  const url = { scope: 'url', value: 'https://example.com/' };
  for (const page of [url.value, 'https://media.example.com/gallery', 'http://example.com:8080/',
    'https://www.example.com./']) {
    assert.equal(findPageExclusion([url, domain], page), domain);
  }
  assert.equal(findPageExclusion([domain], 'https://notexample.com/'), null);
});

test('rules persist locally, emit changes, and can be removed independently', async () => {
  const listeners = new Set();
  let stored;
  const chromeApi = { storage: {
    local: {
      async get() { return { [pageExclusionsKey]: stored }; },
      async set(data) {
        stored = data[pageExclusionsKey];
        for (const emit of listeners) emit({ [pageExclusionsKey]: { newValue: stored } }, 'local');
      },
    },
    onChanged: { addListener(fn) { listeners.add(fn); }, removeListener(fn) { listeners.delete(fn); } },
  } };
  const changes = [];
  const stop = observePageExclusions(change => changes.push(change), chromeApi);
  const url = { scope: 'url', value: 'https://example.com/' };
  const domain = { scope: 'domain', value: 'example.com' };
  const imageWidgets = { scope: widgetExclusionScopes.image, value: url.value };
  await setPageExclusion(url, true, chromeApi);
  await setPageExclusion(imageWidgets, true, chromeApi);
  await setPageExclusion(domain, true, chromeApi);
  await setPageExclusion(url, false, chromeApi);
  assert.deepEqual(getHiddenWidgetTypes(await loadPageExclusions(chromeApi), url.value), ['image']);
  assert.deepEqual(getHiddenWidgetTypes([imageWidgets], `${url.value}#other`), []);
  assert.equal(findPageExclusion([imageWidgets], url.value), null);
  stop();
  await setPageExclusion(domain, false, chromeApi);
  assert.deepEqual(await loadPageExclusions(chromeApi), [imageWidgets]);
  await setPageExclusion(imageWidgets, false, chromeApi);
  assert.deepEqual(changes, [[url], [url, imageWidgets], [url, imageWidgets, domain], [imageWidgets, domain]]);
  assert.deepEqual(await loadPageExclusions(chromeApi), []);
});

test('widget rules change together in one write without duplicates', async () => {
  const value = 'https://example.com/';
  const image = { scope: widgetExclusionScopes.image, value };
  const video = { scope: widgetExclusionScopes.video, value };
  const audio = { scope: widgetExclusionScopes.audio, value };
  const other = { scope: widgetExclusionScopes.video, value: 'https://example.com/other' };
  let stored = [image, other];
  let writes = 0;
  const chromeApi = { storage: { local: {
    async get() { return { [pageExclusionsKey]: stored }; },
    async set(data) { stored = data[pageExclusionsKey]; writes += 1; },
  } } };
  await setPageExclusions([image, video, audio], true, chromeApi);
  assert.deepEqual(stored, [other, image, video, audio]);
  assert.deepEqual(getHiddenWidgetTypes(stored, value), ['image', 'video', 'audio']);
  await setPageExclusions([image, video, audio], false, chromeApi);
  assert.deepEqual(stored, [other]);
  assert.equal(writes, 2);
});
