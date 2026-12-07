import {
  clearAtlasManagedOpacity,
  describeReferrerAssetElement,
  markAtlasManagedOpacity,
} from './assets.js';
import { statusMatchItemForAsset as statusMatchItemForRuntime } from './asset-match-runtime.js';
import { createReferrerBadgePresentation } from './badge-model.js';
import { resolveReferrerBadgeState } from './referrer-state.js';
import { resolveStateFileId } from './state-file-id.js';

export function createReferrerBadgeManager({
  decorateAsset = (asset) => asset,
  dismissedBadgeElements = new WeakSet(),
  getCurrentPageUrl = () => globalThis.location?.href ?? '',
  getOverlayController,
  getVisibleRect,
  isWidgetHidden = () => false,
  placeBadge = () => null,
  queueStatusCheck,
  removeBadgeHost = () => {},
  removeDirectBadge,
  removeOverlayBadge,
  viewportPadding,
}) {
  const assetIds = new Map();
  const assetsById = new Map();
  const elementsById = new Map();
  const renderedIds = new Set();
  const statesById = new Map();
  const originalOpacityByElement = new WeakMap();
  let nextAssetId = 0;
  let openCounts = {};

  function sync(element) {
    const rawAsset = describeReferrerAssetElement(element);
    const asset = rawAsset === null ? null : decorateAsset(rawAsset);

    if (asset === null || !element?.isConnected) {
      remove(element);

      return false;
    }

    removeDirectBadge(element);

    const id = getAssetId(element);
    const previousAsset = assetsById.get(id);
    const nextState = stateForSyncedAsset(previousAsset, asset, statesById.get(id));
    const refreshOpenCounts = previousAsset === undefined
      || previousAsset.referrerUrl !== asset.referrerUrl;

    assetsById.set(id, asset);
    if (nextState === null) {
      statesById.delete(id);
    } else {
      statesById.set(id, nextState);
    }

    render(id, nextState ?? {});
    queueStatusCheck(asset.referrerUrl, {
      matchItem: statusMatchItemForAsset(asset),
      refreshOpenCounts,
    });

    return getVisibleRect(element) !== null;
  }

  function remove(element) {
    const id = assetIds.get(element);

    if (id === undefined) {
      restoreOpacity(element);

      return;
    }

    if (renderedIds.has(id)) {
      removeOverlayBadge(id);
      renderedIds.delete(id);
    }

    removeBadgeHost(id);
    assetIds.delete(element);
    assetsById.delete(id);
    elementsById.delete(id);
    statesById.delete(id);
    restoreOpacity(element);
  }

  function positionKnown() {
    for (const element of assetIds.keys()) {
      if (!element.isConnected || describeReferrerAssetElement(element) === null) {
        remove(element);

        continue;
      }

      sync(element);
    }
  }

  function refreshKnownReferrers(options = {}) {
    const referrerUrls = new Set([...assetsById.values()].map((asset) => asset.referrerUrl));

    for (const referrerUrl of referrerUrls) {
      queueStatusCheck(referrerUrl, {
        refreshOpenCounts: options.refreshOpenCounts !== false,
        refreshStatus: options.refreshStatus !== false,
      });
    }
  }

  function updateByReferrerUrl(referrerUrl, nextState) {
    for (const [id, asset] of assetsById.entries()) {
      if (asset.referrerUrl === referrerUrl) {
        update(id, nextState);
      }
    }
  }

  function replaceByReferrerUrl(referrerUrl, nextState) {
    for (const [id, asset] of assetsById.entries()) {
      if (asset.referrerUrl === referrerUrl) {
        render(id, nextState);
      }
    }
  }

  function updateByDownloadEvent(payload) {
    const referrerUrl = typeof payload?.referrerUrl === 'string' ? payload.referrerUrl : null;
    const eventIdentity = referrerUrl === null ? null : decorateAsset({ referrerUrl }).matchIdentity;
    const fileId = Number(payload?.file?.id ?? payload?.download?.file_id);

    for (const [id, asset] of assetsById.entries()) {
      const currentFileId = resolveStateFileId(statesById.get(id) ?? {});
      const matchesFile = Number.isInteger(fileId) && fileId > 0 && currentFileId === fileId;
      const matchesReferrer = referrerUrl !== null && (asset.referrerUrl === referrerUrl
        || (eventIdentity && asset.matchIdentity?.match_url === eventIdentity.match_url
          && asset.matchIdentity?.rule_digest === eventIdentity.rule_digest));

      if (matchesFile || matchesReferrer) {
        update(id, withoutUndefinedValues({
          download: payload.download,
          file: payload.file,
          reaction: payload.reaction,
        }));
      }
    }
  }

  function getAssetId(element) {
    const existingId = assetIds.get(element);

    if (existingId !== undefined) {
      return existingId;
    }

    const id = `referrer-asset-${nextAssetId}`;

    nextAssetId += 1;
    assetIds.set(element, id);
    elementsById.set(id, element);

    return id;
  }

  function update(id, nextState) {
    render(id, {
      ...(statesById.get(id) ?? {}),
      ...nextState,
    });
  }

  function render(id, nextState) {
    const element = elementsById.get(id);
    const asset = assetsById.get(id);

    if (element === undefined || asset === undefined) {
      return;
    }

    statesById.set(id, nextState);
    if (dismissedBadgeElements.has(element)) return;

    const displayState = isWidgetHidden(asset) ? null : resolveDisplayState(asset, nextState);

    if (displayState === null) {
      if (renderedIds.has(id)) {
        removeOverlayBadge(id);
        renderedIds.delete(id);
      }

      removeBadgeHost(id);
      restoreOpacity(element);

      return;
    }

    const visibleRect = getVisibleRect(element);

    if (visibleRect === null) {
      if (renderedIds.has(id)) {
        removeOverlayBadge(id);
        renderedIds.delete(id);
      }

      removeBadgeHost(id);
      restoreOpacity(element);

      return;
    }

    dim(element);
    const placement = placeBadge(id, element, asset) ?? {};
    getOverlayController().upsertBadge(
      id,
      createReferrerBadgePresentation(
        asset,
        visibleRect,
        viewportPadding,
        displayState,
        placement,
      ),
    );
    renderedIds.add(id);
  }

  function resolveDisplayState(asset, atlasState) {
    return resolveReferrerBadgeState({
      atlasState,
      currentPageUrl: getCurrentPageUrl(),
      openCounts,
      referrerUrl: asset.referrerUrl,
    });
  }

  function updateOpenCounts(nextOpenCounts) {
    openCounts = nextOpenCounts && typeof nextOpenCounts === 'object' ? nextOpenCounts : {};

    for (const id of assetsById.keys()) {
      render(id, statesById.get(id) ?? {});
    }
  }

  function getAtlasStateByReferrerUrl(referrerUrl) {
    for (const [id, asset] of assetsById.entries()) {
      if (asset.referrerUrl === referrerUrl) {
        return statesById.get(id) ?? {};
      }
    }

    return {};
  }

  function dim(element) {
    if (!originalOpacityByElement.has(element)) {
      originalOpacityByElement.set(element, element.style?.opacity ?? '');
    }

    if (element?.style) {
      markAtlasManagedOpacity(element);
      element.style.opacity = '0.3';
    }
  }

  function restoreOpacity(element) {
    if (!originalOpacityByElement.has(element) || !element?.style) {
      return;
    }

    element.style.opacity = originalOpacityByElement.get(element);
    clearAtlasManagedOpacity(element);
    originalOpacityByElement.delete(element);
  }

  function getKnownReferrerUrls() {
    return [...new Set([...assetsById.values()]
      .map((asset) => asset.referrerUrl)
      .filter((referrerUrl) => typeof referrerUrl === 'string' && referrerUrl !== ''))];
  }

  return {
    clear() {
      for (const element of assetIds.keys()) remove(element);
      openCounts = {};
    },
    finishDismissal(id) {
      renderedIds.delete(id);
      restoreOpacity(elementsById.get(id));
    },
    getElement: (id) => elementsById.get(id),
    getKnownReferrerUrls,
    positionKnown,
    refreshWidgets(types) {
      for (const [id, asset] of assetsById) {
        if (types.includes(asset.type)) render(id, statesById.get(id) ?? {});
      }
    },
    getAtlasStateByReferrerUrl,
    refreshKnownReferrers,
    remove,
    replaceByReferrerUrl,
    sync,
    updateByDownloadEvent,
    updateByReferrerUrl,
    updateOpenCounts,
  };
}

function statusMatchItemForAsset(asset) {
  return statusMatchItemForRuntime(asset, 'referrer');
}

function withoutUndefinedValues(values) {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
}

function stateForSyncedAsset(previousAsset, nextAsset, currentState) {
  if (
    !previousAsset
    || previousAsset.referrerUrl === nextAsset.referrerUrl
  ) {
    return currentState ?? null;
  }

  return null;
}
