import assert from 'node:assert/strict';
import test from 'node:test';

import { listenForFlipCloseModifier } from '../src/content/flip-close-modifier.js';

function createTarget() {
  const listeners = new Map();
  return {
    addEventListener(name, listener) { listeners.set(name, listener); },
    fire(name, event = {}) { listeners.get(name)?.(event); },
  };
}

test('reports Ctrl + Alt held only on change and releases it on blur, hiding or session end', () => {
  const windowContext = createTarget();
  windowContext.document = createTarget();
  const controller = new globalThis.AbortController();
  const changes = [];
  listenForFlipCloseModifier({ onChange: held => changes.push(held), signal: controller.signal, windowContext });

  windowContext.fire('keydown', { altKey: true, ctrlKey: false });
  windowContext.fire('keydown', { altKey: true, ctrlKey: true });
  windowContext.fire('pointermove', { altKey: true, ctrlKey: true });
  windowContext.fire('keyup', { altKey: true, ctrlKey: false });
  windowContext.fire('pointerdown', { altKey: true, ctrlKey: true });
  windowContext.fire('blur');
  windowContext.fire('keydown', { altKey: true, ctrlKey: true });
  windowContext.document.fire('visibilitychange');
  windowContext.fire('keydown', { altKey: true, ctrlKey: true });
  controller.abort();

  assert.deepEqual(changes, [true, false, true, false, true, false, true, false]);
});
