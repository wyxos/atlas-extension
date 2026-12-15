import { mergeAssetState } from './asset-state.js';
import { isDesktopPairingRequiredError, isDesktopUnavailableError } from '../shared/desktop-contract.js';

const statusRequestBatchSize = 300;

export function createStatusCheckQueue({
  applyAssetState,
  applyOpenCounts,
  applyReferrerState,
  clearAssetState,
  clearReferrerState,
  delayMs,
  fetchAssetStatuses,
  fetchOpenCounts,
  reportFailure = () => {},
  windowRef = window,
}) {
  const checkedAssetSources = new Set();
  const cachedAssetStates = new Map();
  const cachedReferrerStates = new Map();
  const checkedReferrerUrls = new Set();
  const pendingAssetSources = new Set();
  // Status key -> an older URL the same file may be saved under. The key's own
  // result wins; the fallback applies only when the key finds nothing.
  const assetFallbackSources = new Map();
  const pendingMatchItems = new Map();
  const pendingOpenReferrerUrls = new Set();
  const requestedOpenReferrerUrls = new Set();
  const pendingReferrerUrls = new Set();
  let scheduledStatusCheck = null;
  let generation = 0;

  function queueAssetStatusCheck(source, options = {}) {
    if (options.fallbackSource && options.fallbackSource !== source) {
      assetFallbackSources.set(source, options.fallbackSource);
    }
    const queuedMatchItem = queueMatchItem(options.matchItem, {
      targetKey: source,
      targetType: 'asset',
    });

    if (checkedAssetSources.has(source)) {
      reapplyCachedAssetState(source);
      if (queuedMatchItem) {
        scheduleFlush();
      }

      return;
    }

    if (pendingAssetSources.has(source)) {
      return;
    }

    pendingAssetSources.add(source);
    scheduleFlush();
  }

  function queueReferrerStatusCheck(referrerUrl, options = {}) {
    let shouldSchedule = false;
    const shouldRefreshStatus = options.refreshStatus === true;

    if (queueMatchItem(options.matchItem, {
      targetKey: referrerUrl,
      targetType: 'referrer',
    })) {
      shouldSchedule = true;
    }

    // A startup policy/preferences reset can cancel the first lookup after the
    // badge manager already knows the link. Ensure one lookup per generation
    // even when that manager's unchanged-link rescan does not request a refresh.
    if ((options.refreshOpenCounts === true || !requestedOpenReferrerUrls.has(referrerUrl))
      && !pendingOpenReferrerUrls.has(referrerUrl)) {
      pendingOpenReferrerUrls.add(referrerUrl);
      requestedOpenReferrerUrls.add(referrerUrl);
      shouldSchedule = true;
    }

    if (shouldRefreshStatus) {
      pendingReferrerUrls.add(referrerUrl);
      shouldSchedule = true;
    } else if (checkedReferrerUrls.has(referrerUrl)) {
      reapplyCachedReferrerState(referrerUrl);
    } else if (!pendingReferrerUrls.has(referrerUrl)) {
      pendingReferrerUrls.add(referrerUrl);
      shouldSchedule = true;
    }

    if (shouldSchedule) {
      scheduleFlush();
    }
  }

  function markAssetSourceChecked(source, state = null) {
    checkedAssetSources.add(source);
    const current = cachedAssetStates.get(source);
    const next = current && state ? mergeAssetState(current, state) : state;
    cachedAssetStates.set(source, next);
    return next;
  }

  function markReferrerUrlChecked(referrerUrl, state = null) {
    checkedReferrerUrls.add(referrerUrl);
    cachedReferrerStates.set(referrerUrl, state);
  }

  function forgetAssetSource(source) {
    checkedAssetSources.delete(source);
    cachedAssetStates.delete(source);
  }

  function reset() {
    generation += 1;
    checkedAssetSources.clear();
    cachedAssetStates.clear();
    cachedReferrerStates.clear();
    checkedReferrerUrls.clear();
    pendingAssetSources.clear();
    assetFallbackSources.clear();
    pendingMatchItems.clear();
    pendingOpenReferrerUrls.clear();
    requestedOpenReferrerUrls.clear();
    pendingReferrerUrls.clear();

    if (scheduledStatusCheck !== null) {
      windowRef.clearTimeout?.(scheduledStatusCheck);
      scheduledStatusCheck = null;
    }
  }

  function queueMatchItem(matchItem, target) {
    if (!matchItem || typeof matchItem !== 'object') {
      return false;
    }

    const lookupId = String(matchItem.lookup_id ?? '').trim();
    if (lookupId === '') {
      return false;
    }

    pendingMatchItems.set(lookupId, {
      ...matchItem,
      targetKey: target.targetKey,
      targetType: target.targetType,
    });

    return true;
  }

  function scheduleFlush() {
    if (scheduledStatusCheck !== null) {
      return;
    }

    scheduledStatusCheck = windowRef.setTimeout(() => {
      scheduledStatusCheck = null;
      void flush();
    }, delayMs);
  }

  async function flush() {
    const requestGeneration = generation;
    const assetUrls = [...pendingAssetSources];
    const matchItems = [...pendingMatchItems.values()];
    const openReferrerUrls = [...pendingOpenReferrerUrls];
    const referrerUrls = [...pendingReferrerUrls];

    pendingAssetSources.clear();
    pendingMatchItems.clear();
    pendingOpenReferrerUrls.clear();
    pendingReferrerUrls.clear();

    if (assetUrls.length === 0 && referrerUrls.length === 0 && matchItems.length === 0 && openReferrerUrls.length === 0) {
      return;
    }

    const shouldFetchStatus = assetUrls.length > 0 || referrerUrls.length > 0 || matchItems.length > 0;
    const requestedAssetUrls = [...new Set(assetUrls.flatMap(url => [url, assetFallbackSources.get(url)].filter(Boolean)))];
    const statusRequests = buildStatusRequests({ assetUrls: requestedAssetUrls, matchItems, referrerUrls });
    const [statusResult, openCountResult] = await Promise.allSettled([
      shouldFetchStatus
        ? fetchStatusBatches(statusRequests)
        : Promise.resolve({ assets: {}, referrers: {} }),
      openReferrerUrls.length > 0 ? fetchOpenCounts({ referrerUrls: openReferrerUrls }) : Promise.resolve({ counts: {} }),
    ]);

    if (requestGeneration !== generation) return;

    if (openCountResult.status === 'fulfilled') {
      applyOpenCounts(openReferrerUrls, openCountResult.value.counts ?? {});
    } else {
      for (const referrerUrl of openReferrerUrls) requestedOpenReferrerUrls.delete(referrerUrl);
      reportFailure('Could not check open tabs. Duplicate-tab information may be out of date.');
    }

    if (statusResult.status !== 'fulfilled') {
      const error = statusResult.reason;
      if (!isDesktopUnavailableError(error) && !isDesktopPairingRequiredError(error)) {
        reportFailure('Could not check library status. Scan the page again.');
      }
      return;
    }

    applyStatusPayload({
      assetUrls,
      matchItems,
      payload: statusResult.value,
      referrerUrls,
    });
  }

  async function fetchStatusBatches(statusRequests) {
    const payload = { assets: {}, matches: {}, referrers: {} };

    for (const statusRequest of statusRequests) {
      mergeStatusPayload(payload, await fetchAssetStatuses(statusRequest));
    }

    return payload;
  }

  function applyStatusPayload({ assetUrls, matchItems, payload, referrerUrls }) {
    for (const assetUrl of assetUrls) {
      const fallbackSource = assetFallbackSources.get(assetUrl);
      const state = payload.assets?.[assetUrl] ?? (fallbackSource ? payload.assets?.[fallbackSource] : null) ?? null;

      const next = markAssetSourceChecked(assetUrl, state);
      if (next !== null) {
        applyAssetState(assetUrl, next);
      } else {
        clearAssetState(assetUrl);
      }
    }

    for (const referrerUrl of referrerUrls) {
      const state = payload.referrers?.[referrerUrl] ?? null;

      checkedReferrerUrls.add(referrerUrl);
      cachedReferrerStates.set(referrerUrl, state);
      if (state !== null) {
        applyReferrerState(referrerUrl, state);
      } else {
        clearReferrerState(referrerUrl);
      }
    }

    for (const matchItem of matchItems) {
      const state = payload.matches?.[matchItem.lookup_id] ?? null;

      if (state === null) {
        continue;
      }

      if (matchItem.targetType === 'asset' && assetFallbackSources.has(matchItem.targetKey)
        && payload.assets?.[matchItem.targetKey]) {
        continue;
      }

      if (matchItem.targetType === 'referrer') {
        checkedReferrerUrls.add(matchItem.targetKey);
        cachedReferrerStates.set(matchItem.targetKey, state);
        applyReferrerState(matchItem.targetKey, state);
      } else {
        applyAssetState(matchItem.targetKey, markAssetSourceChecked(matchItem.targetKey, state));
      }
    }
  }

  function reapplyCachedAssetState(source) {
    const state = cachedAssetStates.get(source) ?? null;

    if (state !== null) {
      applyAssetState(source, state);
    } else {
      clearAssetState(source);
    }
  }

  function reapplyCachedReferrerState(referrerUrl) {
    const state = cachedReferrerStates.get(referrerUrl) ?? null;

    if (state !== null) {
      applyReferrerState(referrerUrl, state);
    } else {
      clearReferrerState(referrerUrl);
    }
  }

  return {
    forgetAssetSource,
    markAssetSourceChecked,
    markReferrerUrlChecked,
    queueAssetStatusCheck,
    queueReferrerStatusCheck,
    reset,
  };
}

function buildStatusRequests({ assetUrls, matchItems, referrerUrls }) {
  const maxLength = Math.max(assetUrls.length, matchItems.length, referrerUrls.length);
  const requests = [];

  for (let offset = 0; offset < maxLength; offset += statusRequestBatchSize) {
    requests.push({
      assetUrls: assetUrls.slice(offset, offset + statusRequestBatchSize),
      matchItems: matchItems.slice(offset, offset + statusRequestBatchSize),
      referrerUrls: referrerUrls.slice(offset, offset + statusRequestBatchSize),
    });
  }

  return requests;
}

function mergeStatusPayload(target, source) {
  mergeStatusPayloadSection(target.assets, source?.assets);
  mergeStatusPayloadSection(target.matches, source?.matches);
  mergeStatusPayloadSection(target.referrers, source?.referrers);
}

function mergeStatusPayloadSection(target, source) {
  if (!source || typeof source !== 'object') {
    return;
  }

  Object.assign(target, source);
}
