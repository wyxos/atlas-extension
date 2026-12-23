import {
  automaticVideoDownload,
  normalizeAssetSourceDomain,
  resolveVideoDownload,
} from '../shared/asset-source-preferences.js';
import {
  desktopCapabilities,
  desktopCapabilitiesFromStorageChange,
  hasDesktopCapability,
  loadDesktopCapabilities,
} from '../shared/desktop-capabilities.js';
import { safeSettingSaveError } from './close-tab-mode-state.js';

const unsupportedMessage = 'Update Atlas Desktop to change video downloads here.';

// The choice itself lives in the website settings that Desktop syncs. This
// only adds what is being saved and whether the connected Desktop can save it.
export function createVideoDownloadState({
  clearFailure = () => {},
  getLocationHref = () => globalThis.location?.href,
  getPreferences,
  onChanged = () => {},
  onStorageChanged = globalThis.chrome?.storage?.onChanged,
  reportFailure = () => {},
  save,
  storage,
}) {
  let pending = null;
  let supported = false;

  const siteDomain = () => normalizeAssetSourceDomain(getLocationHref());

  async function initialize() {
    onStorageChanged?.addListener?.((changes, areaName) => {
      const capabilities = desktopCapabilitiesFromStorageChange(changes, areaName);
      if (capabilities !== null) setSupported(capabilities);
    });
    setSupported(await loadDesktopCapabilities(storage));
  }

  function setSupported(capabilities) {
    const next = hasDesktopCapability(capabilities, desktopCapabilities.videoDownload);
    if (next === supported) return;
    supported = next;
    onChanged();
  }

  async function set(videoDownload) {
    const site = siteDomain();
    if (site === null || !supported || pending !== null) return;
    pending = videoDownload;
    clearFailure();
    onChanged();
    try {
      await save({ siteDomain: site, videoDownload });
    } catch (error) {
      reportFailure(safeSettingSaveError(error, 'video download'));
    } finally {
      pending = null;
      onChanged();
    }
  }

  function presentationState(asset) {
    const site = siteDomain();
    if (asset?.type !== 'video' || site === null) return null;
    return {
      available: true,
      mode: pending ?? resolveVideoDownload(getPreferences(), site) ?? automaticVideoDownload,
      supported,
      ...(supported ? {} : { unsupportedMessage }),
      ...(pending === null ? {} : { saving: true }),
    };
  }

  return { initialize, presentationState, set };
}
