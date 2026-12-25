import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloseTabIntentManager } from '../src/background/close-tab-intents.js';
import { armCloseTabForReaction } from '../src/content/close-tab-reactions.js';
import { createGalleryReactionRuntime } from '../src/content/gallery-reaction-runtime.js';
import { closeTabModes } from '../src/shared/close-tab-preferences.js';

test('On complete waits for the gallery downloads without showing a close error', async () => {
  const assetUrls = ['https://fixture.test/image-one.jpg', 'https://fixture.test/image-two.jpg'];
  const closedTabs = [];
  const errors = [];
  const manager = createCloseTabIntentManager({
    tabsApi: { remove(tabId, callback) { closedTabs.push(tabId); callback(); } },
  });
  const runtime = createGalleryReactionRuntime({
    getOverlay: () => ({ showError: message => errors.push(message) }),
    updateBadgeState() {},
    closeAfterReaction: payload => armCloseTabForReaction(payload, {
      loadModeForSiteDomain: async () => closeTabModes.onComplete,
      locationContext: new URL('https://fixture.test/gallery'),
      sendIntent: intent => manager.armCloseIntent({ ...intent, tabId: 42 }),
    }),
  }, {
    createOperation: () => ({
      run: async () => ({ items: assetUrls.map(asset_url => ({ asset_url, download: { status: 'queued' } })) }),
    }),
  });

  await runtime.react(() => runtime.start({ id: 'synthetic', event: { type: 'like' } }));
  assert.deepEqual(errors, []);
  assert.deepEqual(closedTabs, []);

  manager.handleDownloadEvent({ assetUrl: assetUrls[0], download: { status: 'completed' } });
  assert.deepEqual(closedTabs, []);
  manager.handleDownloadEvent({ assetUrl: assetUrls[1], download: { status: 'completed' } });
  assert.deepEqual(closedTabs, [42]);
});

test('a gallery still reports a Chrome close failure when Chrome returns an error', async () => {
  const errors = [];
  const runtime = createGalleryReactionRuntime({
    getOverlay: () => ({ showError: message => errors.push(message) }),
    updateBadgeState() {},
    closeAfterReaction: async () => ({ closeResult: { closed: false, error: 'Tabs cannot be edited right now.' } }),
  }, {
    createOperation: () => ({ run: async () => ({ items: [] }) }),
  });

  await runtime.react(() => runtime.start({ id: 'synthetic', event: { type: 'like' } }));
  assert.deepEqual(errors, ['The gallery was queued, but Chrome could not close the tab.']);
});

test('a gallery started with Alt + Ctrl flips the close tab setting', async () => {
  const intents = [];
  const startGallery = async (event, siteMode = closeTabModes.afterQueue) => {
    const runtime = createGalleryReactionRuntime({
      getOverlay: () => ({ showError() {} }),
      updateBadgeState() {},
      closeAfterReaction: (payload, reactionType, signal, canAutoClose, flipCloseTab) => armCloseTabForReaction(payload, {
        flipCloseTab,
        loadModeForSiteDomain: async () => siteMode,
        locationContext: new URL('https://fixture.test/gallery'),
        sendIntent: intent => intents.push(intent),
      }),
    }, {
      createOperation: () => ({
        run: async () => ({ items: [{ asset_url: 'https://fixture.test/image.jpg', download: { status: 'queued' } }] }),
      }),
    });
    await runtime.react(() => runtime.start({ id: 'synthetic', event }));
  };

  await startGallery({ type: 'like', flipCloseTab: true });
  assert.deepEqual(intents, []);

  await startGallery({ type: 'like' });
  assert.equal(intents.length, 1);

  await startGallery({ type: 'like', flipCloseTab: true }, closeTabModes.off);
  assert.equal(intents.length, 2);
  assert.equal(intents[1].mode, closeTabModes.afterQueue);
});

function fixture() {
  const errors = [];
  const cleared = [];
  const closed = [];
  const progress = [];
  let attempts = 0;
  let dismissFailed = false;
  let state = { phase: 'collecting' };
  const overlay = { showError: value => errors.push(value), clearError: value => cleared.push(value),
    showCollectionProgress: value => progress.push(value), clearCollectionProgress() {} };
  const operation = {
    get state() { return state; },
    async run(callbacks) {
      attempts++;
      state = { phase: attempts === 1 ? 'paused' : 'completed' };
      callbacks.onProgress(state);
      if (attempts === 1) throw Object.assign(new Error('Synthetic timeout'), { code: 'DESKTOP_TIMEOUT' });
      callbacks.onAccepted({ items: [{ asset_url: 'https://fixture.test/image' }] });
      return { items: [{ file: { id: 1 } }] };
    },
    async dismiss() { if (dismissFailed) throw new Error('Synthetic acknowledgement loss'); },
    cancel() {},
  };
  const runtime = createGalleryReactionRuntime({ getOverlay: () => overlay, updateBadgeState() {}, applyAccepted() {},
    closeAfterReaction: payload => closed.push(payload) }, { createOperation: () => operation });
  return { runtime, errors, cleared, closed, progress,
    failDismiss(value) { dismissFailed = value; },
    start: () => runtime.react(() => runtime.start({ id: 'synthetic', event: { type: 'like' } })) };
}

test('paused collections retain waiting reactions, and Close releases them in order', async () => {
  const f = fixture();
  await f.start();
  assert.equal(f.closed.length, 0);
  const actions = [];
  const first = f.runtime.react(() => { actions.push('first'); });
  const second = f.runtime.react(() => { actions.push('second'); });
  await assert.rejects(f.runtime.inspect('preview', () => {}), { code: 'BATCH_COLLECTION_BUSY' });
  assert.deepEqual(actions, []);
  assert.equal(f.progress.at(-1).waitingReactions, 2);
  await f.runtime.dismiss();
  await Promise.all([first, second]);
  assert.deepEqual(actions, ['first', 'second']);
  assert.equal(f.errors.length, 1);
});

test('Retry clears the owned failure notice and closes only after the whole collection succeeds', async () => {
  const f = fixture();
  await f.start();
  const notice = f.errors[0];
  await f.runtime.retry();
  assert.ok(f.cleared.includes(notice));
  assert.equal(f.closed.length, 1);
  assert.equal(f.progress.at(-1).phase, 'completed');
});

test('Retry completes before the next reaction and does not close the tab ahead of it', async () => {
  const f = fixture();
  await f.start();
  const next = f.runtime.react(delayed => {
    assert.equal(delayed, true);
    assert.equal(f.progress.at(-1).phase, 'completed');
    assert.deepEqual(f.closed, []);
  });
  await f.runtime.retry();
  await next;
  assert.deepEqual(f.closed, []);
});

test('a failed Close keeps the pending operation visible and prevents replacement', async () => {
  const f = fixture();
  await f.start();
  f.failDismiss(true);
  await f.runtime.dismiss();
  assert.match(f.errors.at(-1), /Could not close/);
  const notice = f.errors.at(-1);
  assert.equal(f.progress.at(-1).phase, 'paused');
  let replaced = false;
  const next = f.runtime.react(() => { replaced = true; });
  assert.equal(replaced, false);
  f.failDismiss(false);
  await f.runtime.dismiss();
  await next;
  assert.equal(replaced, true);
  assert.ok(f.cleared.includes(notice));
});

test('a real action waits for preview navigation to finish without another click', async () => {
  const f = fixture();
  let finish;
  const preview = f.runtime.inspect('same', () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  assert.strictEqual(f.runtime.inspect('same', () => {}), preview);
  await assert.rejects(f.runtime.inspect('different', () => {}), { code: 'BATCH_COLLECTION_BUSY' });
  let acted = false;
  const action = f.runtime.react(() => { acted = true; });
  assert.equal(acted, false);
  finish();
  await preview;
  await action;
  assert.equal(acted, true);
  assert.deepEqual(f.errors, []);
});

test('an active reaction serializes distinct clicks and coalesces consecutive duplicates', async () => {
  const f = fixture();
  let finish;
  const active = f.runtime.react(() => new Promise(resolve => { finish = resolve; }), 'active');
  const actions = [];
  const first = f.runtime.react(() => { actions.push('first'); }, 'first');
  assert.strictEqual(f.runtime.react(() => { actions.push('duplicate'); }, 'first'), first);
  const second = f.runtime.react(() => { actions.push('second'); }, 'second');
  await Promise.resolve();
  assert.deepEqual(actions, []);
  finish();
  await Promise.all([active, first, second]);
  assert.deepEqual(actions, ['first', 'second']);
  assert.deepEqual(f.errors, []);
});

test('ending the page session drops reactions that have not started', async () => {
  const controller = new globalThis.AbortController();
  const runtime = createGalleryReactionRuntime({ signal: controller.signal });
  let finish;
  const active = runtime.react(() => new Promise(resolve => { finish = resolve; }));
  let acted = false;
  const waiting = runtime.react(() => { acted = true; });
  await Promise.resolve();
  controller.abort();
  await waiting;
  finish();
  await active;
  assert.equal(acted, false);
});

test('repeated reactions inside a collecting gallery are ignored and the tab still closes', async () => {
  const item = {};
  const outside = {};
  const gallery = { contains: element => element === item };
  const closed = [];
  const finishes = [];
  let attempts = 0;
  const runtime = createGalleryReactionRuntime({
    getOverlay: () => ({ showError() {}, clearError() {}, showCollectionProgress() {}, clearCollectionProgress() {} }),
    updateBadgeState() {},
    applyAccepted() {},
    closeAfterReaction: payload => closed.push(payload),
  }, {
    createOperation: () => ({
      state: { phase: 'completed' },
      async run() {
        attempts += 1;
        await new Promise(resolve => { finishes.push(resolve); });
        if (attempts === 1) throw Object.assign(new Error('Synthetic timeout'), { code: 'DESKTOP_TIMEOUT' });
        return { items: [] };
      },
      async dismiss() {},
    }),
  });
  let repeats = 0;
  const repeat = key => runtime.react(() => { repeats += 1; }, key, { element: item, gallery });
  const settle = () => new Promise(resolve => { globalThis.setImmediate(resolve); });

  const first = runtime.react(
    () => runtime.start({ id: 'synthetic', event: { type: 'like' } }), 'slide-1', { element: item, gallery },
  );
  await settle();
  await repeat('slide-2');
  await repeat('slide-3');
  finishes.shift()();
  await first;

  const retry = runtime.retry();
  await settle();
  await repeat('slide-4');
  finishes.shift()();
  await retry;
  assert.equal(repeats, 0);
  assert.equal(closed.length, 1);

  // Finished galleries and media elsewhere on the page still accept reactions.
  await repeat('slide-1');
  assert.equal(repeats, 1);
  let finish;
  const other = runtime.react(() => new Promise(resolve => { finish = resolve; }), 'other', { element: outside });
  await settle();
  const queued = repeat('slide-1');
  finish();
  await Promise.all([other, queued]);
  assert.equal(repeats, 2);
});
