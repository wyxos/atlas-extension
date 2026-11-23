import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { pageActivityEvent, pageActivityRequestEvent } from '../src/content/page-activity-events.js';

const source = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/content/location-bridge.js'),
  'utf8',
);

test('location bridge dispatches page-world SPA navigation events', () => {
  assert.match(source, /atlas-extension-location-change/);
  assert.match(source, /pushState/);
  assert.match(source, /replaceState/);
  assert.match(source, /dispatchEvent/);
});

test('location bridge does not reserve global page-world lexical names', () => {
  const context = {
    window: {
      addEventListener() {},
      dispatchEvent() {},
      Event: class Event {},
      history: {
        pushState() {},
        replaceState() {},
      },
    },
    installRequestSessionObserver() {},
    createVideoNetworkSourceObserver() {},
    pageActivityEvent,
    pageActivityRequestEvent,
  };
  context.window.window = context.window;
  vm.createContext(context);

  vm.runInContext(source.replace(/^import .*;\s*/gm, ''), context);

  assert.doesNotThrow(() => {
    vm.runInContext(`
      let eventName;
      let installKey;
      let dispatchLocationChange;
      let bindHistoryMethod;
    `, context);
  });
});

test('document-start hooks activate on permission and stop as the current URL becomes excluded', () => {
  const { Event, EventTarget, CustomEvent } = globalThis;
  const events = [];
  const window = Object.assign(new EventTarget(), {
    Event,
    history: { pushState() {}, replaceState() {} },
  });
  let allowed = false;
  const apply = () => window.dispatchEvent(new CustomEvent(pageActivityEvent, { detail: allowed }));
  window.addEventListener(pageActivityRequestEvent, apply);
  window.addEventListener('atlas-extension-location-change', apply);
  vm.runInNewContext(source.replace(/^import .*;\s*/gm, ''), {
    window, pageActivityEvent, pageActivityRequestEvent,
    installRequestSessionObserver() { events.push('session'); return () => events.push('stop session'); },
    createVideoNetworkSourceObserver() { events.push('media'); return () => events.push('stop media'); },
  });
  assert.deepEqual(events, []);
  allowed = true;
  window.history.pushState();
  window.history.replaceState();
  assert.deepEqual(events, ['session', 'media']);
  allowed = false;
  window.history.pushState();
  assert.deepEqual(events, ['session', 'media', 'stop media', 'stop session']);
});
