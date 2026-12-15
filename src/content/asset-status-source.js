// The URL that keys an asset's Library status on this page. A streamed video
// uses its resolved stream URL, so videos that share the page URL stay apart.
export function assetStatusSource(asset) {
  return asset?.statusSource ?? asset?.source;
}
