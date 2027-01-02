import { replacePageFunction } from './page-instrumentation.js';
import { createWholeVideoFiles, hasMediaData } from './whole-video-files.js';

const queryEvent = 'atlas-extension-video-network-query';
const resultEvent = 'atlas-extension-video-network-result';
// Sent with a blob URL when the source behind that stream is learned or changes.
export const videoNetworkChangeEvent = 'atlas-extension-video-network-change';
const maxEntries = 512;
// Long videos list thousands of segments. Keep the master playlist's links too.
const maxPlaylistParts = 8192;
// Comparing bytes takes milliseconds. Stop after this many misses, which long
// videos reach once playback passes the kept start of their file.
const maxFileMisses = 12;

export function withVideoNetworkCandidate(asset, element) {
  if (asset.type !== 'video' || asset.source !== element?.ownerDocument?.location?.href) return asset;
  const networkMediaCandidate = readVideoNetworkSource(element);
  return networkMediaCandidate ? { ...asset, networkMediaCandidate } : asset;
}

// A streamed video falls back to the page URL as its source, which every
// video on the page shares. Reactions save the stream's own URL, so status
// lookups use it too, with the page URL kept as a fallback for older saves.
export function withVideoStatusSource(asset, element) {
  const url = withoutFragment(withVideoNetworkCandidate(asset, element).networkMediaCandidate?.url);
  return url && url !== asset.source ? { ...asset, statusSource: url } : asset;
}

// Match the URL a reaction saves: the background drops the fragment.
function withoutFragment(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href;
  } catch {
    return undefined;
  }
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
  let active = true;
  let downloads = new WeakMap();
  let mediaSources = new WeakMap();
  let sourceBuffers = new WeakMap();
  let bufferFiles = new WeakMap();
  let responseStreams = new WeakMap();
  let responseReaders = new WeakMap();
  const wholeFiles = createWholeVideoFiles();
  const objectUrls = new Map();
  const playlistByPart = new Map();
  const playlists = new Map();
  const downloadedPlaylists = new Map();
  let streamCount = 0;
  const restore = [];

  const remember = (map, key, value, limit = maxEntries) => {
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
  };
  const rememberPlaylist = (text, url) => {
    if (!text.startsWith('#EXTM3U')) return;
    remember(playlists, url, true);
    if (text.length > 256 * 1024) return;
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
        remember(playlistByPart, partUrl, previous === undefined || previous === url ? url : null, maxPlaylistParts);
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
  // Players often repackage segments before appending them, which hides where
  // the bytes came from. Accept the playlist only when nothing else on the page
  // could be the source: one stream, one playlist tree, and segments from it.
  const onlyPlaylist = () => {
    if (streamCount !== 1 || playlists.size === 0 || playlists.size >= maxEntries) return undefined;
    const roots = new Set([...playlists.keys()].map(url => playlistByPart.has(url) ? mediaUrl(url)?.url : url));
    const [url] = roots;
    return roots.size === 1 && url && downloadedPlaylists.has(url) ? { url, kind: 'manifest' } : undefined;
  };
  // Every buffer must come from one file. Audio from somewhere else means the
  // matched file is not the whole video.
  const wholeFile = ({ buffers }) => {
    const [first] = buffers ?? [];
    return first?.url && buffers.every(buffer => buffer.url === first.url && !buffer.conflict) ? first.url : undefined;
  };
  const matchWholeFile = (record, buffer, bytes) => {
    if (!hasMediaData(bytes)) return;
    let state = bufferFiles.get(buffer);
    if (!state) {
      state = { misses: 0 };
      bufferFiles.set(buffer, state);
      (record.buffers ??= []).push(state);
    }
    if (wholeFiles.empty || state.conflict || state.misses >= maxFileMisses) return;
    const url = wholeFiles.sourceOf(bytes, state.url);
    if (!url) state.misses += 1;
    else if (state.url && state.url !== url) state.conflict = true;
    else state.url = url;
  };
  const sourceFor = (blobUrl) => {
    const record = objectUrls.get(blobUrl);
    if (record?.kind === 'direct') return record;
    if (!record || record.conflict) return undefined;
    if (record.repackaged) {
      const file = wholeFile(record);
      if (file) return { url: file, kind: 'direct' };
      const source = onlyPlaylist();
      return source && (!record.url || record.url === source.url) ? source : undefined;
    }
    if (!record.entries.size) return undefined;
    const sources = [...record.entries].map(mediaUrl);
    return sources[0] && sources.every(source => source?.url === sources[0].url) ? sources[0] : undefined;
  };
  // The source is usually learned only after the player appends bytes, well
  // after the widget's first lookup. Announce each change once per stream.
  const announce = (record) => {
    for (const blobUrl of record.blobUrls ?? []) {
      const url = sourceFor(blobUrl)?.url ?? '';
      if (record.announced?.get(blobUrl) === url) continue;
      record.announced ??= new Map();
      record.announced.set(blobUrl, url);
      windowContext.dispatchEvent(new windowContext.CustomEvent(videoNetworkChangeEvent, { detail: blobUrl }));
    }
  };

  const trackPiece = (url, response, bytes) => {
    if (active && /^https?:\/\//i.test(url) && !playlistByPart.has(url)) wholeFiles.add(url, response, bytes);
  };
  const trackBody = (body, url, type = '') => {
    if (!active || !url || !/^https?:\/\//i.test(url)) return;
    if (typeof body === 'string') rememberPlaylist(body, url);
    else if (body && typeof body === 'object') {
      if (!downloads.has(body)) trackPiece(url, body, body);
      downloads.set(body, { url, kind: /^video\//i.test(type) ? 'direct' : undefined });
      const playlist = mediaUrl(url);
      if (playlist) remember(downloadedPlaylists, playlist.url, true);
    }
  };
  for (const method of ['blob', 'arrayBuffer', 'text']) {
    const prototype = windowContext.Response?.prototype;
    restore.push(replacePageFunction(prototype, method, original => function (...args) {
      const result = original.apply(this, args);
      if (!active) return result;
      void result.then(body => {
        try {
          if (this.ok) trackBody(body, this.url, method === 'blob' ? body.type : undefined);
        } catch { /* Observation must leave playback intact. */ }
      }, () => {});
      return result;
    }));
  }
  // Players that read a response piece by piece never ask for its whole body.
  const body = windowContext.Response && Object.getOwnPropertyDescriptor(windowContext.Response.prototype, 'body');
  if (body?.configurable && body.get) {
    const { prototype } = windowContext.Response;
    const get = function () {
      const stream = body.get.call(this);
      try {
        if (active && stream && this.ok) responseStreams.set(stream, { url: this.url });
      } catch { /* Preserve the page's response. */ }
      return stream;
    };
    Object.defineProperty(prototype, 'body', { ...body, get });
    restore.push(() => {
      if (Object.getOwnPropertyDescriptor(prototype, 'body')?.get === get) Object.defineProperty(prototype, 'body', body);
    });
  }
  restore.push(replacePageFunction(windowContext.ReadableStream?.prototype, 'getReader', getReader => function (...args) {
    const reader = getReader.apply(this, args);
    const response = responseStreams.get(this);
    if (response) responseReaders.set(reader, response);
    return reader;
  }));
  restore.push(replacePageFunction(windowContext.ReadableStreamDefaultReader?.prototype, 'read', read => function (...args) {
    const result = read.apply(this, args);
    const response = active && responseReaders.get(this);
    if (!response) return result;
    void result.then(({ value }) => {
      try {
        trackPiece(response.url, response, value);
      } catch { /* Observation must leave playback intact. */ }
    }, () => {});
    return result;
  }));
  const xhr = windowContext.XMLHttpRequest?.prototype;
  for (const property of ['response', 'responseText']) {
    const descriptor = xhr && Object.getOwnPropertyDescriptor(xhr, property);
    if (!descriptor?.configurable || !descriptor.get) continue;
    const get = function () {
      const body = descriptor.get.call(this);
      try {
        if (active && this.readyState === 4 && this.status >= 200 && this.status < 300) {
          trackBody(body, this.responseURL, this.responseType === 'blob' ? body?.type : undefined);
        }
      } catch { /* Preserve the page's response. */ }
      return body;
    };
    Object.defineProperty(xhr, property, { ...descriptor, get });
    restore.push(() => {
      if (Object.getOwnPropertyDescriptor(xhr, property)?.get === get) {
        Object.defineProperty(xhr, property, descriptor);
      }
    });
  }
  restore.push(replacePageFunction(windowContext.URL, 'createObjectURL', create => function (object) {
      const url = create.call(this, object);
      if (!active) return url;
      const download = downloads.get(object);
      if (download?.kind === 'direct') remember(objectUrls, url, download);
      else if (windowContext.MediaSource && object instanceof windowContext.MediaSource) {
        const record = mediaSources.get(object) ?? { entries: new Set() };
        (record.blobUrls ??= new Set()).add(url);
        mediaSources.set(object, record);
        remember(objectUrls, url, record);
      }
      return url;
  }));
  restore.push(replacePageFunction(windowContext.MediaSource?.prototype, 'addSourceBuffer', add => function (...args) {
      const buffer = add.apply(this, args);
      if (active) sourceBuffers.set(buffer, this);
      return buffer;
  }));
  restore.push(replacePageFunction(windowContext.SourceBuffer?.prototype, 'appendBuffer', append => function (bytes) {
      const result = append.call(this, bytes);
      if (!active) return result;
      const owner = sourceBuffers.get(this);
      if (!owner) return result;
      const download = downloads.get(bytes) ?? downloads.get(bytes?.buffer);
      const record = mediaSources.get(owner) ?? { entries: new Set() };
      if (!record.appended) {
        record.appended = true;
        streamCount += 1;
      }
      if (download) {
        // Keep a bounded sample. Remember a conflicting source once observed.
        const source = mediaUrl(download.url);
        if (!source || (record.url && record.url !== source.url)) record.conflict = true;
        else record.url = source.url;
        record.entries.add(download.url);
        if (record.entries.size > 12) record.entries.delete(record.entries.values().next().value);
      } else {
        record.repackaged = true;
      }
      mediaSources.set(owner, record);
      try {
        if (!download) matchWholeFile(record, this, bytes);
        announce(record);
      } catch { /* Observation must leave playback intact. */ }
      return result;
  }));
  const onQuery = (event) => {
    const source = sourceFor(event.detail);
    if (source) windowContext.dispatchEvent(new windowContext.CustomEvent(resultEvent, {
      detail: JSON.stringify({ blobUrl: event.detail, source }),
    }));
  };
  windowContext.addEventListener(queryEvent, onQuery);
  return () => {
    active = false;
    downloads = new WeakMap();
    mediaSources = new WeakMap();
    sourceBuffers = new WeakMap();
    bufferFiles = new WeakMap();
    responseStreams = new WeakMap();
    responseReaders = new WeakMap();
    wholeFiles.clear();
    objectUrls.clear();
    playlistByPart.clear();
    playlists.clear();
    downloadedPlaylists.clear();
    windowContext.removeEventListener(queryEvent, onQuery);
    for (const restoreProperty of restore.reverse()) restoreProperty();
  };
}
