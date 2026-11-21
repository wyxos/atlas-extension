import { getAssetTarget, getCurrentAssetSourcePreferences } from '../assets.js';
export function galleryImageSourcePreference(spec, location) {
  const host = location?.hostname ?? (() => { try { return new URL(location?.href).hostname; } catch { return ''; } })();
  const profile = getCurrentAssetSourcePreferences().profiles.find(profile => profile.domain === host.replace(/^www\./, ''));
  return profile?.asset.imageSourcePreference ?? spec.sourceMode;
}
export function galleryMedia(image, spec, location, imageSourcePreference = galleryImageSourcePreference(spec, location)) {
  const asset = getAssetTarget(image, { imageSourcePreference,
    // A gallery video may acquire its URL through currentSrc after insertion.
    // Do not capture the page fallback while it is still loading. Ready blob
    // players retain the same extraction fallback as individual video capture.
    allowMediaPageFallback: Number(image?.readyState) >= 1 });
  if (!asset) return null;
  try {
    const url = new URL(asset.source);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (spec.mediaHosts?.length && (url.protocol !== 'https:' || !spec.mediaHosts.includes(url.hostname))) return null;
    return asset;
  } catch { return null; }
}
