import { getAssetReferrerHref } from './assets.js';
import { shouldConfirmReferrerOpen } from './referrer-state.js';

const sameTabTargets = new Set(['', '_self', '_parent', '_top']);

export function createReferrerOpenGuard({
  confirmOpen,
  getAtlasState,
  getCurrentPageUrl,
  getOpenCounts,
  openInNewTab,
}) {
  async function handleEvent(event) {
    const anchor = resolveAnchor(event);

    if (anchor === null) {
      return false;
    }

    const referrerUrl = anchor.href;
    const reason = shouldConfirmReferrerOpen({
      atlasState: getAtlasState(referrerUrl) ?? {},
      currentPageUrl: getCurrentPageUrl(),
      openCounts: getOpenCounts(),
      opensInSameTab: opensInSameTab(event, anchor),
      referrerUrl,
    });

    if (reason === null) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();

    const confirmed = await confirmOpen({ reason, url: referrerUrl });

    if (confirmed !== true) {
      return true;
    }

    openInNewTab(referrerUrl);

    return true;
  }

  function handleBrowserEvent(event) {
    void handleEvent(event);
  }

  return {
    handleBrowserEvent,
    handleEvent,
  };
}

function resolveAnchor(event) {
  if (event?.composedPath?.().some(node => node.matches?.('.atlas-referrer-dismiss'))) return null;
  const target = event?.target;
  const anchor = target?.closest?.('a[href]');

  if (isAnchor(anchor)) {
    return anchor;
  }

  const referrerHref = isElement(target) ? getAssetReferrerHref(target) : null;

  return referrerHref === null ? null : { href: referrerHref };
}

function opensInSameTab(event, anchor) {
  if (event.type !== 'click' || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) {
    return false;
  }

  const target = anchor.target || anchor.ownerDocument?.querySelector?.('base[target]')?.target || '';

  return sameTabTargets.has(target.toLowerCase());
}

function isAnchor(value) {
  return String(value?.tagName ?? 'A').toUpperCase() === 'A' && typeof value?.href === 'string';
}

function isElement(value) {
  return typeof globalThis.Element === 'function' && value instanceof globalThis.Element;
}
