import assert from 'node:assert/strict';
import test from 'node:test';

import { createReferrerOpenGuard } from '../src/content/referrer-open-guard.js';

test('confirms before opening a reacted referrer', async () => {
  const confirmed = [];
  const openedTabs = [];
  const event = createClickEvent('https://example.test/post#one');
  const guard = createReferrerOpenGuard({
    confirmOpen: (request) => {
      confirmed.push(request);

      return Promise.resolve(true);
    },
    getAtlasState: () => ({ reaction: { type: 'like' } }),
    getCurrentPageUrl: () => 'https://example.test/feed',
    getOpenCounts: () => ({}),
    openInNewTab: (url) => openedTabs.push(url),
  });

  assert.equal(await guard.handleEvent(event), true);
  assert.equal(event.defaultPrevented, true);
  assert.equal(confirmed[0].reason, 'reacted');
  assert.deepEqual(openedTabs, ['https://example.test/post#one']);
});

test('confirms before opening a referrer that is open elsewhere', async () => {
  const openedTabs = [];
  const event = createClickEvent('https://example.test/post#one', {
    button: 1,
    type: 'auxclick',
  });
  const guard = createReferrerOpenGuard({
    confirmOpen: () => Promise.resolve(true),
    getAtlasState: () => ({}),
    getCurrentPageUrl: () => 'https://example.test/feed',
    getOpenCounts: () => ({ 'https://example.test/post#one': 1 }),
    openInNewTab: (url) => openedTabs.push(url),
  });

  assert.equal(await guard.handleEvent(event), true);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(openedTabs, ['https://example.test/post#one']);
});

test('allows normal browser handling when a referrer has no guarded state', async () => {
  const event = createClickEvent('https://example.test/post#one');
  const guard = createReferrerOpenGuard({
    confirmOpen: () => Promise.resolve(false),
    getAtlasState: () => ({}),
    getCurrentPageUrl: () => 'https://example.test/feed',
    getOpenCounts: () => ({}),
    openInNewTab: () => {},
  });

  assert.equal(await guard.handleEvent(event), false);
  assert.equal(event.defaultPrevented, false);
});

test('a link that stays in this tab never asks about other open tabs', async () => {
  const home = 'https://example.test/home';
  const post = 'https://example.test/post';

  for (const [link, currentPage] of [[home, home], [home, post], [post, home]]) {
    for (const target of ['', '_self', '_TOP']) {
      const event = createClickEvent(link, { target });
      assert.equal(await openTabGuard(currentPage, { [home]: 2, [post]: 2 }).handleEvent(event), false);
      assert.equal(event.defaultPrevented, false);
    }
  }
});

test('a link that opens another tab still asks when the page is already open', async () => {
  const post = 'https://example.test/post';
  const newTabClicks = [
    { target: '_blank' },
    { baseTarget: '_blank' },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { button: 1, type: 'auxclick' },
    { button: 1, type: 'mousedown' },
  ];

  for (const options of newTabClicks) {
    const event = createClickEvent(post, options);
    assert.equal(await openTabGuard('https://example.test/home', { [post]: 1 }).handleEvent(event), true);
    assert.equal(event.defaultPrevented, true);
  }
});

test('a reacted page does not ask again when its own link is followed in the same tab', async () => {
  const post = 'https://example.test/post';
  const reacted = { reaction: { type: 'like' } };

  assert.equal(await openTabGuard(post, {}, reacted).handleEvent(createClickEvent(post)), false);
  assert.equal(await openTabGuard(post, {}, reacted).handleEvent(createClickEvent(post, { ctrlKey: true })), true);
});

function openTabGuard(currentPageUrl, openCounts, atlasState = {}) {
  return createReferrerOpenGuard({
    confirmOpen: () => Promise.resolve(false),
    getAtlasState: () => atlasState,
    getCurrentPageUrl: () => currentPageUrl,
    getOpenCounts: () => openCounts,
    openInNewTab: () => assert.fail('a declined prompt must not open a tab'),
  });
}

function createClickEvent(url, options = {}) {
  const anchor = {
    href: url,
    ownerDocument: {
      querySelector: () => (options.baseTarget ? { target: options.baseTarget } : null),
    },
    target: options.target ?? '',
  };

  return {
    altKey: options.altKey ?? false,
    button: options.button ?? 0,
    ctrlKey: options.ctrlKey ?? false,
    defaultPrevented: false,
    metaKey: options.metaKey ?? false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    shiftKey: options.shiftKey ?? false,
    stopImmediatePropagation() {
      this.stopped = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    target: {
      closest: (selector) => (selector === 'a[href]' ? anchor : null),
    },
    type: options.type ?? 'click',
  };
}
