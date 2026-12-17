import assert from 'node:assert/strict';
import test from 'node:test';

import {
  claimShortcutEvent,
  handleAssetShortcutEvent,
  flipCloseTabFromShortcutEvent,
  reactionFromAssetShortcutEvent,
  reactionFromBadgeShortcutEvent,
} from '../src/content/asset-shortcuts.js';

function createNode({ closest = () => null } = {}) {
  return { closest };
}

function createEvent({
  altKey = true,
  button = 0,
  ctrlKey = false,
  metaKey = false,
  path = [],
  shiftKey = false,
  target = path[0] ?? createNode(),
  type = 'click',
} = {}) {
  let defaultPrevented = false;
  let propagationStopped = false;
  let immediatePropagationStopped = false;

  return {
    altKey,
    button,
    ctrlKey,
    metaKey,
    shiftKey,
    composedPath: () => path,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault: () => {
      defaultPrevented = true;
    },
    get propagationStopped() {
      return propagationStopped;
    },
    stopPropagation: () => {
      propagationStopped = true;
    },
    get immediatePropagationStopped() {
      return immediatePropagationStopped;
    },
    stopImmediatePropagation: () => {
      immediatePropagationStopped = true;
    },
    target,
    type,
  };
}

test('maps Atlas asset shortcut mouse events to reactions', () => {
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 0, type: 'click' })), 'love');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 1, type: 'mousedown' })), 'like');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 2, type: 'contextmenu' })), 'blacklist');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ altKey: false, button: 0, type: 'click' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 1, type: 'auxclick' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 3, type: 'mousedown' })), 'save');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 4, type: 'mousedown' })), 'save');
});

test('Alt + side button saves only without Shift or Meta, on press', () => {
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ altKey: false, button: 3, type: 'mousedown' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 3, shiftKey: true, type: 'mousedown' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 4, metaKey: true, type: 'mousedown' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 3, type: 'mouseup' })), null);
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ button: 4, type: 'auxclick' })), null);
});

test('a claimed side button press also swallows its release so the page does not navigate', () => {
  const asset = createNode();
  const reactions = [];
  const options = {
    getAssetIdForElement: (element) => (element === asset ? 'asset-1' : null),
    onReact: (reaction) => reactions.push(reaction),
  };
  const press = createEvent({ button: 3, path: [asset], type: 'mousedown' });

  assert.equal(handleAssetShortcutEvent(press, options), true);
  assert.deepEqual(reactions, [{ id: 'asset-1', type: 'save' }]);
  assert.equal(press.defaultPrevented, true);
  assert.equal(press.propagationStopped, true);

  // Alt is often released before the button.
  const release = createEvent({ altKey: false, button: 3, path: [asset], type: 'mouseup' });
  const auxclick = createEvent({ altKey: false, button: 3, path: [asset], type: 'auxclick' });
  assert.equal(handleAssetShortcutEvent(release, options), true);
  assert.equal(handleAssetShortcutEvent(auxclick, options), true);
  for (const event of [release, auxclick]) {
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.propagationStopped, true);
    assert.equal(event.immediatePropagationStopped, true);
  }
  assert.equal(reactions.length, 1);

  // The claim ends with the auxclick: a plain side button release navigates again.
  const nextRelease = createEvent({ altKey: false, button: 3, path: [asset], type: 'mouseup' });
  assert.equal(handleAssetShortcutEvent(nextRelease, options), false);
  assert.equal(nextRelease.defaultPrevented, false);
});

test('side button releases stay with the page when Atlas did not claim the press', () => {
  const options = { getAssetIdForElement: () => null, onReact: () => assert.fail('no reaction expected') };
  const press = createEvent({ button: 4, path: [createNode()], type: 'mousedown' });

  assert.equal(handleAssetShortcutEvent(press, options), false);
  assert.equal(press.defaultPrevented, false);

  for (const type of ['mouseup', 'auxclick']) {
    const event = createEvent({ button: 4, path: [createNode()], type });
    assert.equal(handleAssetShortcutEvent(event, options), false);
    assert.equal(event.defaultPrevented, false);
  }
});

test('a new side button press forgets a release that never arrived', () => {
  const asset = createNode();
  const options = { getAssetIdForElement: (element) => (element === asset ? 'asset-1' : null), onReact: () => {} };

  handleAssetShortcutEvent(createEvent({ button: 4, path: [asset], type: 'mousedown' }), options);
  handleAssetShortcutEvent(createEvent({ altKey: false, button: 4, path: [createNode()], type: 'mousedown' }), options);

  const release = createEvent({ altKey: false, button: 4, path: [createNode()], type: 'mouseup' });
  assert.equal(handleAssetShortcutEvent(release, options), false);
  assert.equal(release.defaultPrevented, false);
});

test('a widget claim swallows the side button release at the window listener', () => {
  const press = createEvent({ button: 3, type: 'mousedown' });
  claimShortcutEvent(press);
  assert.equal(press.defaultPrevented, true);
  assert.equal(press.propagationStopped, true);

  const suppressedTarget = createNode({
    closest: (selector) => (selector.includes('data-atlas-asset-badge') ? createNode() : null),
  });
  const options = { getAssetIdForElement: () => null, onReact: () => {} };
  const release = createEvent({ button: 3, path: [suppressedTarget], type: 'mouseup' });
  const auxclick = createEvent({ button: 3, path: [suppressedTarget], type: 'auxclick' });

  assert.equal(handleAssetShortcutEvent(release, options), true);
  assert.equal(handleAssetShortcutEvent(auxclick, options), true);
  assert.equal(release.defaultPrevented, true);
  assert.equal(auxclick.defaultPrevented, true);
});

test('dispatches shortcuts only for registered detected assets', () => {
  const asset = createNode();
  const reactions = [];
  const event = createEvent({ path: [asset], type: 'click' });

  assert.equal(handleAssetShortcutEvent(event, {
    getAssetIdForElement: (element) => (element === asset ? 'asset-1' : null),
    onReact: (reaction) => reactions.push(reaction),
  }), true);

  assert.deepEqual(reactions, [{ id: 'asset-1', type: 'love' }]);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true);

  const gapEvent = createEvent({ path: [createNode()], type: 'click' });
  assert.equal(handleAssetShortcutEvent(gapEvent, {
    getAssetIdForElement: () => null,
    onReact: (reaction) => reactions.push(reaction),
  }), false);
  assert.equal(gapEvent.defaultPrevented, false);
});

test('ignores shortcuts from interactive or badge targets', () => {
  const asset = createNode();
  const suppressedTarget = createNode({
    closest: (selector) => (selector.includes('button') ? createNode() : null),
  });
  const badgeTarget = createNode({
    closest: (selector) => (selector.includes('data-atlas-asset-badge') ? createNode() : null),
  });
  const reactions = [];

  for (const target of [suppressedTarget, badgeTarget]) {
    const event = createEvent({ path: [target, asset], target, type: 'click' });

    assert.equal(handleAssetShortcutEvent(event, {
      getAssetIdForElement: (element) => (element === asset ? 'asset-1' : null),
      onReact: (reaction) => reactions.push(reaction),
    }), false);
    assert.equal(event.defaultPrevented, false);
  }

  assert.deepEqual(reactions, []);
});

test('maps badge-local shortcut events without treating the badge as suppressed', () => {
  const badgeTarget = createNode();

  assert.equal(reactionFromBadgeShortcutEvent(createEvent({
    path: [badgeTarget],
    target: badgeTarget,
    type: 'click',
  })), 'love');
  assert.equal(reactionFromBadgeShortcutEvent(createEvent({
    button: 1,
    path: [badgeTarget],
    target: badgeTarget,
    type: 'mousedown',
  })), 'like');
  assert.equal(reactionFromBadgeShortcutEvent(createEvent({
    button: 2,
    path: [badgeTarget],
    target: badgeTarget,
    type: 'contextmenu',
  })), 'blacklist');
  assert.equal(reactionFromBadgeShortcutEvent(createEvent({
    button: 3,
    path: [badgeTarget],
    target: badgeTarget,
    type: 'mousedown',
  })), 'save');
});

test('suppresses badge-local shortcuts from widget controls', () => {
  const buttonTarget = createNode({
    closest: (selector) => (selector.includes('button') ? createNode() : null),
  });
  const linkTarget = createNode({
    closest: (selector) => (selector.includes('a') ? createNode() : null),
  });
  const inputTarget = createNode({
    closest: (selector) => (selector.includes('input') ? createNode() : null),
  });

  for (const target of [buttonTarget, linkTarget, inputTarget]) {
    assert.equal(reactionFromBadgeShortcutEvent(createEvent({
      path: [target],
      target,
      type: 'click',
    })), null);
  }
});

test('Alt + Ctrl reacts as usual and asks to flip the close tab setting', () => {
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ ctrlKey: true, button: 0, type: 'click' })), 'love');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ ctrlKey: true, button: 1, type: 'mousedown' })), 'like');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ ctrlKey: true, button: 2, type: 'contextmenu' })), 'blacklist');
  assert.equal(reactionFromAssetShortcutEvent(createEvent({ ctrlKey: true, button: 3, type: 'mousedown' })), 'save');
  assert.equal(flipCloseTabFromShortcutEvent(createEvent({ ctrlKey: true })), true);
  assert.equal(flipCloseTabFromShortcutEvent(createEvent({ ctrlKey: false })), false);
  assert.equal(flipCloseTabFromShortcutEvent(createEvent({ altKey: false, ctrlKey: true })), false);

  const asset = createNode();
  const reactions = [];
  const options = {
    getAssetIdForElement: (element) => (element === asset ? 'asset-1' : null),
    onReact: (reaction) => reactions.push(reaction),
  };

  handleAssetShortcutEvent(createEvent({ ctrlKey: true, path: [asset], type: 'click' }), options);
  handleAssetShortcutEvent(createEvent({ path: [asset], type: 'click' }), options);
  handleAssetShortcutEvent(createEvent({ button: 4, ctrlKey: true, path: [asset], type: 'mousedown' }), options);
  handleAssetShortcutEvent(createEvent({ button: 4, ctrlKey: true, path: [asset], type: 'auxclick' }), options);

  assert.deepEqual(reactions, [
    { id: 'asset-1', type: 'love', flipCloseTab: true },
    { id: 'asset-1', type: 'love' },
    { id: 'asset-1', type: 'save', flipCloseTab: true },
  ]);
});
