import { createOverlayStyles } from './overlay-styles.js';

const assetBadgeMaxWidth = 300;
const assetBadgeMinWidth = 180;
const badgeHostAttribute = 'data-atlas-extension-badge-host';
const compactBadgeHeight = 50;
const compactBadgeWidth = 40;
const maximumAncestorDepth = 5;
const maximumCoverDepth = 12;
const videoControlOffset = 48;

export function createBadgeHostManager({
  documentContext = document,
  getComputedStyle = globalThis.getComputedStyle?.bind(globalThis),
} = {}) {
  const hostsById = new Map();
  const retainedOwners = new WeakMap();
  const uncoveredOwners = new WeakMap();
  let isVisible = true;

  function placeBadge(id, element, asset = {}, options = {}) {
    const owner = resolveOwner(element, asset);

    if (owner === null) {
      remove(id);

      return null;
    }

    const host = ensureHost(id, owner);
    const placement = createPlacementStyles({
      asset,
      element,
      owner,
      placement: options.placement,
      variant: options.variant,
      viewportPadding: options.viewportPadding ?? 0,
    });

    if (placement === null) {
      remove(id);

      return null;
    }

    Object.assign(host.host.style, placement.hostStyle);
    applyHostVisibility(host.host);

    return {
      badgeStyle: placement.badgeStyle,
      hostStyle: placement.hostStyle,
      portalTarget: host.portalTarget,
    };
  }

  // Players such as Instagram's put a transparent click layer over the video
  // outside its wrapper, in a stacking context the badge cannot rise above.
  // Move the badge up to the wrapper that also holds that layer. Keep the
  // choice so scrolling the point off screen does not move the badge back.
  function resolveOwner(element, asset) {
    const remembered = uncoveredOwners.get(element);
    if (remembered?.contains?.(element)) return remembered;

    const owner = resolveBadgeContainer(element, { getComputedStyle });
    const uncovered = owner && uncoveredContainer(owner, element, asset, documentContext);
    if (!uncovered) return owner;

    uncoveredOwners.set(element, uncovered);
    return uncovered;
  }

  function ensureHost(id, owner) {
    const existingHost = hostsById.get(id);

    if (existingHost !== undefined) {
      if (existingHost.owner !== owner) {
        releaseOwner(existingHost.owner);
        retainOwner(owner);
        owner.append(existingHost.host);
        existingHost.owner = owner;
      }

      return existingHost;
    }

    const host = documentContext.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const portalTarget = documentContext.createElement('div');

    host.setAttribute(badgeHostAttribute, 'true');
    shadowRoot.append(createOverlayStyles(documentContext), portalTarget);
    owner.append(host);
    retainOwner(owner);

    const hostEntry = {
      host,
      owner,
      portalTarget,
    };

    hostsById.set(id, hostEntry);

    return hostEntry;
  }

  function remove(id) {
    const existingHost = hostsById.get(id);

    if (existingHost === undefined) {
      return;
    }

    existingHost.host.remove();
    releaseOwner(existingHost.owner);
    hostsById.delete(id);
  }

  function retainOwner(owner) {
    const current = retainedOwners.get(owner);

    if (current !== undefined) {
      current.count += 1;

      return;
    }

    retainedOwners.set(owner, {
      count: 1,
      originalPosition: owner.style?.position ?? '',
    });

    if (stylePositionFor(owner, getComputedStyle) === 'static' && owner.style) {
      owner.style.position = 'relative';
    }
  }

  function releaseOwner(owner) {
    const current = retainedOwners.get(owner);

    if (current === undefined) {
      return;
    }

    current.count -= 1;

    if (current.count > 0) {
      return;
    }

    if (owner.style && owner.style.position === 'relative') {
      owner.style.position = current.originalPosition;
    }
    retainedOwners.delete(owner);
  }

  return {
    async fadeOut(id, element) {
      const host = hostsById.get(id)?.host;
      if (!host) return;

      focusMedia(element);

      if (host.animate && !documentContext.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        await host.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out', fill: 'forwards' })
          .finished.catch(() => {});
      }
    },
    placeBadge,
    remove,
    setVisible(visible) {
      isVisible = visible !== false;

      for (const host of hostsById.values()) {
        applyHostVisibility(host.host);
      }
    },
  };

  function applyHostVisibility(host) {
    host.style.display = isVisible ? 'block' : 'none';
  }
}

function focusMedia(element) {
  const target = element.closest('a[href], [tabindex]') ?? element;
  const needsTabIndex = target.tabIndex < 0 && !target.hasAttribute('tabindex');
  if (needsTabIndex) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  if (!needsTabIndex) return;

  // Removing the temporary tabindex while the media has focus blurs it.
  const cleanUp = () => {
    if (target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex');
  };
  if (target.getRootNode().activeElement === target) {
    target.addEventListener('blur', cleanUp, { once: true });
  } else {
    cleanUp();
  }
}

export function resolveBadgeContainer(element, {
  getComputedStyle = globalThis.getComputedStyle?.bind(globalThis),
} = {}) {
  const directParent = normalizeContainerCandidate(element?.parentElement);

  if (isVisualContainer(directParent, element, { direct: true, getComputedStyle })) {
    return directParent;
  }

  let candidate = normalizeContainerCandidate(directParent?.parentElement);
  let depth = 0;

  while (candidate !== null && depth < maximumAncestorDepth) {
    if (isVisualContainer(candidate, element, { direct: false, getComputedStyle })) {
      return candidate;
    }

    candidate = normalizeContainerCandidate(candidate.parentElement);
    depth += 1;
  }

  return isUsableContainer(directParent) ? directParent : null;
}

function uncoveredContainer(owner, element, asset, documentContext) {
  const mediaRect = rectFor(element);
  const view = documentContext.defaultView;
  if (!hasUsableArea(mediaRect) || !documentContext.elementFromPoint || !view) return null;

  // Test where the badge sits: centered, just above the video controls.
  const x = mediaRect.left + (mediaRect.width / 2);
  const y = Math.max(mediaRect.top, mediaRect.bottom - badgeOffsetForAsset(asset) - 12);
  if (x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight) return null;

  const cover = documentContext.elementFromPoint(x, y);
  if (!cover || cover === element || owner.contains?.(cover) || cover.hasAttribute?.(badgeHostAttribute)) return null;

  let candidate = owner.parentElement;
  for (let depth = 0; candidate && depth < maximumCoverDepth; depth += 1) {
    if (candidate.contains?.(cover)) {
      return isUsableContainer(candidate) && isVisualContainer(candidate, element, { direct: true }) ? candidate : null;
    }
    candidate = candidate.parentElement;
  }

  return null;
}

function createPlacementStyles({
  asset,
  element,
  owner,
  placement,
  variant,
  viewportPadding,
}) {
  const mediaRect = rectFor(element);
  const ownerRect = rectFor(owner);

  if (!hasUsableArea(mediaRect) || !hasUsableArea(ownerRect)) {
    return null;
  }

  const relativeLeft = mediaRect.left - ownerRect.left + Number(owner.scrollLeft ?? 0);
  const relativeTop = mediaRect.top - ownerRect.top + Number(owner.scrollTop ?? 0);
  const top = relativeTop + mediaRect.height - viewportPadding - badgeOffsetForAsset(asset);

  if (variant === 'referrer') {
    return {
      badgeStyle: {
        display: 'flex',
        height: `${compactBadgeHeight}px`,
        maxWidth: `${compactBadgeWidth}px`,
        position: 'static',
        transform: 'none',
        width: `${compactBadgeWidth}px`,
      },
      hostStyle: baseHostStyle({
        left: relativeLeft + mediaRect.width - viewportPadding,
        top,
        transform: 'translate(-100%, -100%)',
        width: compactBadgeWidth,
      }),
    };
  }

  const width = Math.min(
    assetBadgeMaxWidth,
    Math.max(assetBadgeMinWidth, mediaRect.width - (viewportPadding * 2)),
  );

  if (placement !== null && placement !== undefined) {
    const xRatio = Math.min(1, Math.max(0, Number(placement.xRatio)));
    const yRatio = Math.min(1, Math.max(0, Number(placement.yRatio)));

    return {
      badgeStyle: {
        display: 'flex',
        maxWidth: '100%',
        position: 'static',
        transform: 'none',
        width: '100%',
      },
      hostStyle: baseHostStyle({
        left: relativeLeft + (mediaRect.width * xRatio),
        top: relativeTop + (mediaRect.height * yRatio),
        transform: 'translate(-50%, -50%)',
        width,
      }),
    };
  }

  return {
    badgeStyle: {
      display: 'flex',
      maxWidth: '100%',
      position: 'static',
      transform: 'none',
      width: '100%',
    },
    hostStyle: baseHostStyle({
      left: relativeLeft + (mediaRect.width / 2),
      top,
      transform: 'translate(-50%, -100%)',
      width,
    }),
  };
}

function baseHostStyle({
  left,
  top,
  transform,
  width,
}) {
  return {
    display: 'block',
    left: `${Math.round(left)}px`,
    pointerEvents: 'none',
    position: 'absolute',
    top: `${Math.round(top)}px`,
    transform,
    width: `${Math.round(width)}px`,
    // One below the overlay host, so widgets never cover the asset sheet.
    zIndex: '2147483646',
  };
}

function isVisualContainer(candidate, element, {
  direct,
  getComputedStyle,
}) {
  if (!isUsableContainer(candidate)) {
    return false;
  }

  const candidateRect = rectFor(candidate);
  const elementRect = rectFor(element);

  if (!containsRect(candidateRect, elementRect)) {
    return false;
  }

  if (direct) {
    return isReasonableWrapperSize(candidateRect, elementRect, 2.5);
  }

  return isReasonableWrapperSize(candidateRect, elementRect, 3.5)
    && hasVisualContainerCue(candidate, getComputedStyle);
}

function hasVisualContainerCue(element, getComputedStyle) {
  const style = getComputedStyle?.(element) ?? {};

  return ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflow)
    || ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX)
    || ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY)
    || hasNonZeroLength(style.borderRadius)
    || hasNonZeroLength(style.borderTopLeftRadius)
    || style.position !== 'static';
}

function normalizeContainerCandidate(candidate) {
  if (!candidate) {
    return null;
  }

  if (['PICTURE', 'SOURCE'].includes(String(candidate.tagName ?? '').toUpperCase())) {
    return normalizeContainerCandidate(candidate.parentElement);
  }

  return candidate;
}

function isUsableContainer(candidate) {
  return Boolean(
    candidate?.append
      && candidate?.style
      && !['BODY', 'HTML', 'HEAD', 'SCRIPT', 'STYLE'].includes(String(candidate.tagName ?? '').toUpperCase()),
  );
}

function containsRect(containerRect, childRect) {
  const tolerance = 2;

  return hasUsableArea(containerRect)
    && hasUsableArea(childRect)
    && childRect.left >= containerRect.left - tolerance
    && childRect.right <= containerRect.right + tolerance
    && childRect.top >= containerRect.top - tolerance
    && childRect.bottom <= containerRect.bottom + tolerance;
}

function isReasonableWrapperSize(containerRect, childRect, multiplier) {
  return containerRect.width <= (childRect.width * multiplier) + 160
    && containerRect.height <= (childRect.height * multiplier) + 220;
}

function rectFor(element) {
  return element?.getBoundingClientRect?.() ?? null;
}

function hasUsableArea(rect) {
  return Number(rect?.width) > 0 && Number(rect?.height) > 0;
}

function stylePositionFor(element, getComputedStyle) {
  return getComputedStyle?.(element)?.position || element?.style?.position || 'static';
}

function hasNonZeroLength(value) {
  return typeof value === 'string' && value !== '' && value !== '0px' && value !== '0';
}

function badgeOffsetForAsset(asset) {
  return asset?.type === 'video' ? videoControlOffset : 0;
}
