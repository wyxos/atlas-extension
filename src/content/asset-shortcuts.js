const interactiveShortcutTargetSelector = [
  'a',
  'button',
  'input',
  'select',
  'summary',
  'textarea',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="slider"]',
].join(',');
const suppressedShortcutTargetSelector = [
  'input',
  'select',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]',
  '[role="slider"]',
  '[data-atlas-asset-badge="true"]',
  '[data-atlas-extension-badge-host]',
  '#atlas-extension-asset-overlay',
].join(',');

// Mouse side buttons (back and forward). The browser navigates when one is
// released, so a claimed press also swallows that button's mouseup and auxclick.
const sideButtons = new Set([3, 4]);
const claimedSideButtons = new Set();

// Alt + left click: Favorite. Alt + middle click: Like. Alt + right click: Ban.
// Alt + side button: Save (download without reacting).
export function reactionFromAssetShortcutEvent(event) {
  if (!event?.altKey) {
    return null;
  }

  if (event.type === 'click' && event.button === 0) {
    return 'love';
  }

  if (event.type === 'mousedown' && event.button === 1) {
    return 'like';
  }

  if (event.type === 'contextmenu') {
    return 'blacklist';
  }

  if (event.type === 'mousedown' && isSaveShortcutButton(event)) {
    return 'save';
  }

  return null;
}

// Ctrl added to an Alt reaction shortcut flips the site's close tab setting
// for that reaction: a closing site keeps the tab open, and a site set to Off
// closes it once the download queues.
export function flipCloseTabFromShortcutEvent(event) {
  return event?.altKey === true && event.ctrlKey === true;
}

export function handleAssetShortcutEvent(event, options) {
  if (swallowClaimedSideButtonEvent(event)) {
    return true;
  }

  const type = reactionFromAssetShortcutEvent(event);

  if (type === null || hasSuppressedShortcutTarget(event)) {
    return false;
  }

  const directId = hasShortcutTarget(event, interactiveShortcutTargetSelector)
    ? null
    : registeredAssetIdFromEvent(event, options?.getAssetIdForElement);
  const id = directId ?? options?.getFallbackAssetId?.(event);

  if (typeof id !== 'string' || id === '') {
    return false;
  }

  claimShortcutEvent(event);
  options?.onReact?.({ id, type, ...flipCloseTabOption(event) });

  return true;
}

export function reactionFromBadgeShortcutEvent(event) {
  const type = reactionFromAssetShortcutEvent(event);

  if (type === null || hasShortcutTarget(event, interactiveShortcutTargetSelector)) {
    return null;
  }

  return type;
}

// Keep the page from handling a gesture Atlas used. A side button press also
// claims that button's release, even if Alt is let go first.
export function claimShortcutEvent(event) {
  event.preventDefault?.();
  event.stopPropagation?.();

  if (event?.type === 'mousedown' && sideButtons.has(event.button)) {
    claimedSideButtons.add(event.button);
  }
}

export function flipCloseTabOption(event) {
  return flipCloseTabFromShortcutEvent(event) ? { flipCloseTab: true } : {};
}

function isSaveShortcutButton(event) {
  return sideButtons.has(event.button) && event.shiftKey !== true && event.metaKey !== true;
}

function swallowClaimedSideButtonEvent(event) {
  if (event?.type === 'mousedown') {
    // A new press starts a new gesture; forget a release that never arrived.
    claimedSideButtons.delete(event.button);
    return false;
  }

  if ((event?.type !== 'mouseup' && event?.type !== 'auxclick') || !claimedSideButtons.has(event.button)) {
    return false;
  }

  event.preventDefault?.();
  event.stopPropagation?.();
  event.stopImmediatePropagation?.();

  if (event.type === 'auxclick') {
    claimedSideButtons.delete(event.button);
  }

  return true;
}

function registeredAssetIdFromEvent(event, getAssetIdForElement) {
  if (typeof getAssetIdForElement !== 'function') {
    return null;
  }

  for (const target of eventPath(event)) {
    const id = getAssetIdForElement(target);

    if (typeof id === 'string' && id !== '') {
      return id;
    }
  }

  return null;
}

function hasSuppressedShortcutTarget(event) {
  return hasShortcutTarget(event, suppressedShortcutTargetSelector);
}

function hasShortcutTarget(event, selector) {
  return eventPath(event).some((target) => Boolean(target?.closest?.(selector)));
}

function eventPath(event) {
  const path = event?.composedPath?.();

  if (Array.isArray(path) && path.length > 0) {
    return path;
  }

  return event?.target === undefined || event.target === null ? [] : [event.target];
}
