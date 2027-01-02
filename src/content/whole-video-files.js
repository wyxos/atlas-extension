const needleLength = 32;
const needlePositions = [0.2, 0.4, 0.6, 0.8];
// Random media bytes rarely repeat. Silence and padding do, and look alike in
// unrelated files.
const minDistinctBytes = 16;

// Some players download an ordinary MP4 themselves, often in several ranges,
// and repackage it for Media Source Extensions. The media samples are copied
// unchanged, so bytes the player appends identify the file they came from.
// Only complete files qualify: a separate audio or video track, or one segment
// of a stream, would save a silent or partial video.
export function createWholeVideoFiles({ maxFileBytes = 4 * 1024 * 1024, maxBytes = 16 * 1024 * 1024, maxFiles = 64 } = {}) {
  const files = new Map();
  let ignoredResponses = new WeakSet();
  let totalBytes = 0;

  const release = (file) => {
    totalBytes -= file.size;
    file.size = 0;
    file.parts.clear();
  };
  const add = (url, response, chunk) => {
    const bytes = toBytes(chunk);
    if (!bytes?.length || ignoredResponses.has(response)) return;
    let file = files.get(url);
    if (!file?.parts.has(response) && boxType(bytes, 0) === 'ftyp') {
      // The start of the file. A repeated request replaces the earlier copy.
      if (file) release(file);
      file = { first: response, parts: new Map(), size: 0, whole: undefined };
    }
    if (!file || file.whole === false) {
      ignoredResponses.add(response);
      return;
    }
    files.delete(url);
    files.set(url, file);
    const kept = bytes.subarray(0, maxFileBytes - file.size);
    if (kept.length) {
      const part = appendBytes(file.parts.get(response), kept);
      file.parts.set(response, part);
      file.size += kept.length;
      totalBytes += kept.length;
      if (file.whole === undefined && response === file.first) file.whole = isWholeMp4(part.bytes.subarray(0, part.length));
      if (file.whole === false) release(file);
    }
    while (totalBytes > maxBytes || files.size > maxFiles) {
      const [oldest, value] = files.entries().next().value;
      release(value);
      files.delete(oldest);
    }
  };
  const matches = (file, needle) => [...file.parts.values()].some(part => includesBytes(part, needle));
  // The URL of the file that supplied these appended bytes. `current` is the
  // file matched earlier for the same buffer and is checked first.
  const sourceOf = (appended, current) => {
    const needles = mediaNeedles(appended);
    const required = Math.min(2, needles.length);
    if (!required) return undefined;
    const count = file => needles.filter(needle => matches(file, needle)).length;
    const known = files.get(current);
    if (known?.whole && count(known) === needles.length) return current;
    let best;
    // The newest file wins a tie: the same video can be requested again with a
    // fresh signature.
    for (const [url, file] of files) {
      if (!file.whole) continue;
      const found = count(file);
      if (found >= required && found >= (best?.found ?? 0)) best = { found, url };
    }
    return best?.url;
  };

  return {
    add,
    sourceOf,
    get empty() { return totalBytes === 0; },
    clear() {
      files.clear();
      ignoredResponses = new WeakSet();
      totalBytes = 0;
    },
  };
}

// Whether an append carries media rather than only an initialization segment.
export function hasMediaData(appended) {
  return largestMediaData(toBytes(appended)) !== undefined;
}

function toBytes(value) {
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return value instanceof ArrayBuffer ? new Uint8Array(value) : undefined;
}

function appendBytes(part = { bytes: new Uint8Array(0), length: 0 }, chunk) {
  const length = part.length + chunk.length;
  if (length > part.bytes.length) {
    const grown = new Uint8Array(Math.max(length, part.bytes.length * 2));
    grown.set(part.bytes.subarray(0, part.length));
    part.bytes = grown;
  }
  part.bytes.set(chunk, part.length);
  part.length = length;
  return part;
}

function boxType(bytes, offset) {
  return offset + 8 <= bytes.length ? String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)) : undefined;
}

// Yields each MP4 box whose header is available, then `undefined` when the
// next header lies outside the bytes.
function* boxes(bytes, start = 0, end = Infinity) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = start;
  while (offset < end) {
    const type = boxType(bytes, offset);
    if (type === undefined) break;
    let header = 8;
    let size = view.getUint32(offset);
    if (size === 1) {
      if (offset + 16 > bytes.length) break;
      header = 16;
      size = Number(view.getBigUint64(offset + 8));
    } else if (size === 0) size = Infinity;
    if (size < header) break;
    yield { type, start: offset + header, end: offset + size };
    offset += size;
  }
  if (offset < end) yield undefined;
}

// A movie header without `mvex` describes every sample itself, so the file is
// complete. Fragmented files and stream segments have `mvex` or no header.
// Returns undefined while the header has not been downloaded.
function isWholeMp4(bytes) {
  for (const box of boxes(bytes)) {
    if (!box) return undefined;
    if (['moof', 'sidx', 'styp'].includes(box.type)) return false;
    if (box.type !== 'moov') continue;
    for (const child of boxes(bytes, box.start, box.end)) {
      if (!child) return undefined;
      if (child.type === 'mvex') return false;
    }
    return true;
  }
  return undefined;
}

function largestMediaData(bytes) {
  if (!bytes) return undefined;
  let largest;
  for (const box of boxes(bytes)) {
    if (box?.type !== 'mdat') continue;
    const data = bytes.subarray(box.start, Math.min(box.end, bytes.length));
    if (data.length > (largest?.length ?? 0)) largest = data;
  }
  return largest;
}

function mediaNeedles(appended) {
  const data = largestMediaData(toBytes(appended));
  if (!data || data.length < needleLength) return [];
  const starts = new Set(needlePositions.map(position => Math.floor((data.length - needleLength) * position)));
  return [...starts].map(start => data.subarray(start, start + needleLength))
    .filter(needle => new Set(needle).size >= minDistinctBytes);
}

function includesBytes({ bytes, length }, needle) {
  const last = length - needle.length;
  for (let at = bytes.indexOf(needle[0]); at !== -1 && at <= last; at = bytes.indexOf(needle[0], at + 1)) {
    let index = 1;
    while (index < needle.length && bytes[at + index] === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return false;
}
