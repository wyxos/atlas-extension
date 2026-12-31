import { createCollection, galleryError, waitForGalleryCondition } from './collection.js';
import { hasUnsupportedLinkGalleryMedia, isLinkGallery, isLinkGalleryPage, linkGalleryItems, linkGalleryPosition } from './link-scope.js';
import { galleryImageSourcePreference, galleryMedia } from './media.js';

const loadTimeoutMs = 2500;

export function createLinkGallery(profile) {
  const spec = profile.gallery;

  function resolve({ element, locationContext = globalThis.location } = {}) {
    if (!isLinkGallery(profile) || !isLinkGalleryPage(profile, locationContext?.href)) return null;
    const viewer = element?.closest?.(spec.viewerItemSelector) ? element.closest(spec.viewerSelector) : null;
    const link = viewer ? null : element?.closest?.('a[href]');
    if (!viewer && (!link || linkGalleryPosition(profile, link.href) === null)) return null;
    const { root, links } = linkGalleryItems(profile, element.ownerDocument);
    if (links.size < 2 || hasUnsupportedLinkGalleryMedia(profile, root)) return null;
    if (viewer && viewer.querySelectorAll(spec.viewerItemSelector).length > links.size) return null;
    return { available: true, provider: profile.provider, postId: profile.galleryKey, root: viewer ?? root };
  }

  async function collect({ context, locationContext = globalThis.location, waitFor = waitForGalleryCondition,
    documentContext = context?.root?.ownerDocument ?? globalThis.document,
    timeoutMs = loadTimeoutMs, assertActive = () => {}, signal, onItem, onProgress } = {}) {
    const assertCurrent = () => {
      assertActive();
      if (context?.postId !== profile.galleryKey || !isLinkGalleryPage(profile, locationContext?.href)) throw galleryError('BATCH_POST_CHANGED');
    };
    const count = linkGalleryItems(profile, documentContext).links.size;
    const collection = createCollection({ onItem, onProgress, assertCurrent, signal });
    const imageSourcePreference = galleryImageSourcePreference(spec, locationContext);
    // The page can redraw its item, so read the current links every time.
    const currentItem = () => {
      collection.assertUsable();
      const item = linkGalleryItems(profile, documentContext);
      if (item.root && hasUnsupportedLinkGalleryMedia(profile, item.root)) throw galleryError('BATCH_UNSUPPORTED_MEDIA');
      if (count < 2 || item.links.size !== count) throw galleryError('BATCH_INCOMPLETE');
      return item;
    };
    const read = position => {
      for (const link of currentItem().links.get(position) ?? []) {
        for (const image of link.querySelectorAll(spec.imageSelector)) {
          const target = galleryMedia(image, spec, locationContext, imageSourcePreference);
          if (!target) continue;
          const referrer = new URL(link.href);
          referrer.search = '';
          referrer.hash = '';
          return { asset: { ...target, type: 'image', ...(profile.identity ? { providerIdentity: profile.identity } : {}) },
            referrerUrl: referrer.href, source: new URL(locationContext.href).hostname };
        }
      }
      return null;
    };
    const { root } = currentItem();
    const viewer = documentContext.querySelector(spec.viewerSelector);
    const shown = viewer?.querySelectorAll(spec.viewerItemSelector).length ?? 0;
    if (shown > count) throw galleryError('BATCH_UNSUPPORTED_MEDIA');
    if (shown > 0 && shown < count) throw galleryError('BATCH_INCOMPLETE');
    let restoreScroll = null;
    try {
      await collection.progress('collecting', count);
      for (let position = 1; position <= count; position += 1) {
        let item = read(position);
        if (item === null) {
          const link = currentItem().links.get(position)?.[0];
          if (!link) throw galleryError('BATCH_INCOMPLETE');
          restoreScroll ??= rememberScroll(link);
          // Images away from the visible part of a long item load on arrival.
          link.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'center' });
          await waitFor(() => {
            item = read(position);
            return item !== null;
          }, timeoutMs, { roots: [root], documentContext, signal });
        }
        await collection.emit(item);
      }
    } finally { restoreScroll?.(); }
    collection.assertUsable();
    return collection.result();
  }

  return { resolve, collect };
}

function rememberScroll(element) {
  const positions = [];
  for (let current = element.parentElement; current; current = current.parentElement) {
    positions.push([current, current.scrollLeft, current.scrollTop]);
  }
  return () => {
    for (const [target, left, top] of positions) {
      if (target.isConnected && (target.scrollLeft !== left || target.scrollTop !== top)) target.scrollTo({ behavior: 'instant', left, top });
    }
  };
}
