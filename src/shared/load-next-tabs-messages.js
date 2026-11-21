export const loadNextTabsDefaultLimit = 10;
export const loadNextTabsMinLimit = 1;
export const loadNextTabsMaxLimit = 99;
export const loadNextTabsDefaultDelaySeconds = 2;
export const loadNextTabsMaxDelaySeconds = 120;
export const loadNextTabsRequestType = 'atlas-extension.load-next-tabs';
export const stopNextTabsLoadRequestType = 'atlas-extension.stop-next-tabs-load';

const batchKeyPrefix = 'atlasExtensionNextTabsBatch:';

export function loadNextTabsBatchStorageKey(windowId) {
  return `${batchKeyPrefix}${windowId}`;
}

export function normalizeLoadNextTabsDelaySeconds(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
    return loadNextTabsDefaultDelaySeconds;
  }

  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return loadNextTabsDefaultDelaySeconds;

  return Math.round(Math.max(0, Math.min(seconds, loadNextTabsMaxDelaySeconds)) * 10) / 10;
}

export function normalizeLoadNextTabsLimit(value, {
  fallback = loadNextTabsDefaultLimit,
} = {}) {
  if (typeof value === 'string' && value.trim() === '') {
    return clampLimit(fallback) ?? loadNextTabsDefaultLimit;
  }

  return clampLimit(value) ?? clampLimit(fallback) ?? loadNextTabsDefaultLimit;
}

export function stepLoadNextTabsLimit(value, delta) {
  const current = normalizeLoadNextTabsLimit(value);
  const step = Number(delta);

  return normalizeLoadNextTabsLimit(current + (Number.isFinite(step) ? step : 0));
}

function clampLimit(value) {
  const number = Number(value);

  if (!Number.isInteger(number)) {
    return null;
  }

  return Math.max(loadNextTabsMinLimit, Math.min(number, loadNextTabsMaxLimit));
}
