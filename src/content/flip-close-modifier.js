import { flipCloseTabFromShortcutEvent } from './asset-shortcuts.js';

// Report whether the keys that flip the close tab setting (Ctrl + Alt) are
// held, so widgets can say what the next reaction will do to the tab. Pointer
// moves resync a press that started while the page lacked focus.
export function listenForFlipCloseModifier({ onChange, signal, windowContext = window }) {
  let held = false;
  const set = (next) => {
    if (next === held) return;
    held = next;
    onChange(held);
  };
  const sync = (event) => set(flipCloseTabFromShortcutEvent(event));
  const release = () => set(false);
  const options = { capture: true, passive: true, signal };

  for (const name of ['keydown', 'keyup', 'pointermove', 'pointerdown']) {
    windowContext.addEventListener(name, sync, options);
  }
  windowContext.addEventListener('blur', release, options);
  windowContext.document?.addEventListener?.('visibilitychange', release, options);
  signal?.addEventListener('abort', release, { once: true });
}
