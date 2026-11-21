const queryEvent = 'atlas-extension-video-network-query';
const resultEvent = 'atlas-extension-video-network-result';
const maxEntries = 512;

export function withVideoNetworkCandidate(asset, element) {
  if (asset.type !== 'video' || asset.source !== element?.ownerDocument?.location?.href) return asset;
  const networkMediaCandidate = readVideoNetworkSource(element);
  return networkMediaCandidate ? { ...asset, networkMediaCandidate } : asset;
}

export function readVideoNetworkSource(element, windowContext = globalThis.window) {
  if (element?.tagName !== 'VIDEO' || !element.currentSrc?.startsWith('blob:')) return undefined;
  const blobUrl = element.currentSrc;
  let candidate;
  const receive = (event) => {
    try {
      const result = JSON.parse(event.detail);
      if (result.blobUrl === blobUrl) candidate = result.source;
    } catch { /* Ignore unrelated page events. */ }
  };
  windowContext.addEventListener(resultEvent, receive);
  try {
    windowContext.dispatchEvent(new windowContext.CustomEvent(queryEvent, { detail: blobUrl }));
  } finally {
    windowContext.removeEventListener(resultEvent, receive);
  }
  return candidate;
}

export function createVideoNetworkSourceObserver(windowContext) {
  const downloads = new WeakMap();
  const mediaSources = new WeakMap();
  const sourceBuffers = new WeakMap();
  const objectUrls = new Map();
  const playlistByPart = new Map();

  const remember = (map, key, value) => {
    map.set(key, value);
    if (map.size > maxEntries) map.delete(map.keys().next().value);
  };
  const rememberPlaylist = (text, url) => {
    if (text.length > 256 * 1024 || !text.startsWith('#EXTM3U')) return;
    // URI lines cover media segments and variants. URI attributes cover audio
    // renditions and initialization segments. Keys do not identify a video.
    for (const line of text.split(/\r?\n/)) {
      const value = line.trim();
      const part = value.startsWith('#')
        ? /^#EXT-X-(?:MEDIA|MAP):.*?\bURI="([^"]+)"/.exec(value)?.[1]
        : value;
      if (!part) continue;
      try {
        const partUrl = new URL(part, url).href;
        if (partUrl === url) continue;
        const previous = playlistByPart.get(partUrl);
        // A shared segment or rendition cannot identify a unique playlist.
        remember(playlistByPart, partUrl, previous === undefined || previous === url ? url : null);
      } catch { /* Skip invalid playlist entries. */ }
    }
  };
  const mediaUrl = (value) => {
    let url = value;
    const visited = new Set();
    while (playlistByPart.has(url) && !visited.has(url) && visited.size < 8) {
      visited.add(url);
      url = playlistByPart.get(url);
    }
    if (!url || playlistByPart.has(url)) return undefined;
    return visited.size ? { url, kind: 'manifest' } : undefined;
  };
  const sourceFor = (blobUrl) => {
    const record = objectUrls.get(blobUrl);
    if (record?.kind === 'direct') return record;
    if (!record?.entries.size || record.incomplete) return undefined;
    const sources = [...record.entries].map(mediaUrl);
    return sources[0] && sources.every(source => source?.url === sources[0].url) ? sources[0] : undefined;
  };

  const trackBody = (body, url, type = '') => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (typeof body === 'string') rememberPlaylist(body, url);
    else if (body && typeof body === 'object') {
      downloads.set(body, { url, kind: /^video\//i.test(type) ? 'direct' : undefined });
    }
  };
  for (const method of ['blob', 'arrayBuffer', 'text']) {
    const prototype = windowContext.Response?.prototype;
    const original = prototype?.[method];
    if (typeof original !== 'function') continue;
    prototype[method] = function (...args) {
      const result = original.apply(this, args);
      void result.then(body => {
        try {
          if (this.ok) trackBody(body, this.url, method === 'blob' ? body.type : undefined);
        } catch { /* Observation must leave playback intact. */ }
      }, () => {});
      return result;
    };
  }
  const xhr = windowContext.XMLHttpRequest?.prototype;
  for (const property of ['response', 'responseText']) {
    const descriptor = xhr && Object.getOwnPropertyDescriptor(xhr, property);
    if (!descriptor?.configurable || !descriptor.get) continue;
    Object.defineProperty(xhr, property, { ...descriptor, get() {
      const body = descriptor.get.call(this);
      try {
        if (this.readyState === 4 && this.status >= 200 && this.status < 300) {
          trackBody(body, this.responseURL, this.responseType === 'blob' ? body?.type : undefined);
        }
      } catch { /* Preserve the page's response. */ }
      return body;
    } });
  }
  const urlApi = windowContext.URL;
  const create = urlApi?.createObjectURL;
  if (typeof create === 'function') {
    urlApi.createObjectURL = function (object) {
      const url = create.call(this, object);
      const download = downloads.get(object);
      if (download?.kind === 'direct') remember(objectUrls, url, download);
      else if (windowContext.MediaSource && object instanceof windowContext.MediaSource) {
        const record = mediaSources.get(object) ?? { entries: new Set(), incomplete: false };
        mediaSources.set(object, record);
        remember(objectUrls, url, record);
      }
      return url;
    };
  }
  const add = windowContext.MediaSource?.prototype.addSourceBuffer;
  if (typeof add === 'function') {
    windowContext.MediaSource.prototype.addSourceBuffer = function (...args) {
      const buffer = add.apply(this, args);
      sourceBuffers.set(buffer, this);
      return buffer;
    };
  }
  const append = windowContext.SourceBuffer?.prototype.appendBuffer;
  if (typeof append === 'function') {
    windowContext.SourceBuffer.prototype.appendBuffer = function (bytes) {
      const result = append.call(this, bytes);
      const owner = sourceBuffers.get(this);
      if (!owner) return result;
      const download = downloads.get(bytes) ?? downloads.get(bytes?.buffer);
      const record = mediaSources.get(owner) ?? { entries: new Set(), incomplete: false };
      if (download) {
        // Keep a bounded sample. Remember a conflicting source once observed.
        const source = mediaUrl(download.url);
        if (!source || (record.url && record.url !== source.url)) record.incomplete = true;
        else record.url = source.url;
        record.entries.add(download.url);
        if (record.entries.size > 12) record.entries.delete(record.entries.values().next().value);
      } else {
        record.incomplete = true;
      }
      mediaSources.set(owner, record);
      return result;
    };
  }
  windowContext.addEventListener(queryEvent, (event) => {
    const source = sourceFor(event.detail);
    if (source) windowContext.dispatchEvent(new windowContext.CustomEvent(resultEvent, {
      detail: JSON.stringify({ blobUrl: event.detail, source }),
    }));
  });
}
