import assert from 'node:assert/strict';
import test from 'node:test';
import { createVideoNetworkSourceObserver, readVideoNetworkSource, videoNetworkChangeEvent } from '../src/content/video-network-source.js';
import { createWholeVideoFiles } from '../src/content/whole-video-files.js';

function box(type, ...content) {
  const body = Buffer.concat(content);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, body]);
}

// Deterministic media bytes that differ for every seed.
function samples(seed, length) {
  let state = seed * 2654435761 >>> 0;
  return Buffer.from(Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 24;
  }));
}

const plainHeader = box('moov', box('mvhd', Buffer.alloc(100)), box('trak', Buffer.alloc(300)));
const fragmentedHeader = box('moov', box('mvhd', Buffer.alloc(100)), box('trak', Buffer.alloc(300)), box('mvex', Buffer.alloc(32)));
const mp4 = (header, ...media) => Buffer.concat([box('ftyp', Buffer.from('isomisom')), header, box('mdat', ...media)]);
const fragment = media => Buffer.concat([box('moof', Buffer.alloc(200)), box('mdat', media)]);

function clip(seed) {
  const audio = samples(seed * 2, 4000);
  const video = samples(seed * 2 + 1, 20_000);
  return { audio, video, file: mp4(plainHeader, audio, video) };
}

function fixture() {
  let nextId = 0;
  class ReadableStreamDefaultReader {
    constructor(chunks) { this.chunks = chunks; }
    async read() { return this.chunks.length ? { done: false, value: this.chunks.shift() } : { done: true }; }
  }
  class ReadableStream {
    constructor(chunks) { this.chunks = chunks; }
    getReader() { return new ReadableStreamDefaultReader(this.chunks); }
  }
  class Response {
    constructor(url, chunks) { Object.assign(this, { url, chunks, ok: true }); this.stream = new ReadableStream(chunks); }
    get body() { return this.stream; }
    async arrayBuffer() { return new Uint8Array(Buffer.concat(this.chunks)).buffer; }
    async text() { return this.chunks; }
  }
  class SourceBuffer { appendBuffer() {} }
  class MediaSource { addSourceBuffer() { return new SourceBuffer(); } }
  const window = Object.assign(new globalThis.EventTarget(), {
    CustomEvent: globalThis.CustomEvent, MediaSource, ReadableStream, ReadableStreamDefaultReader, Response, SourceBuffer,
    URL: { createObjectURL: () => `blob:https://site.test/${nextId++}` },
  });
  return { stop: createVideoNetworkSourceObserver(window), window };
}

async function download(window, url, file, rangeLength = 9000, chunkLength = 1500) {
  for (let start = 0; start < file.length; start += rangeLength) {
    const range = file.subarray(start, start + rangeLength);
    const chunks = [];
    for (let at = 0; at < range.length; at += chunkLength) chunks.push(new Uint8Array(range.subarray(at, at + chunkLength)));
    const reader = new window.Response(url, chunks).body.getReader();
    while (!(await reader.read()).done);
  }
}

function play(window, ...tracks) {
  const media = new window.MediaSource();
  const video = { tagName: 'VIDEO', currentSrc: window.URL.createObjectURL(media) };
  const buffers = tracks.map(() => media.addSourceBuffer('video/mp4'));
  buffers.forEach(buffer => buffer.appendBuffer(new Uint8Array(Buffer.concat([box('ftyp', Buffer.alloc(8)), fragmentedHeader]))));
  tracks.forEach((track, index) => buffers[index].appendBuffer(new Uint8Array(fragment(track))));
  return { buffers, video };
}

const url = id => `https://cdn.test/${id}?token=synthetic`;

test('a file read in ranges is matched by its media bytes when similar videos loaded around it', async () => {
  const { window } = fixture();
  const clips = [1, 2, 3].map(clip);
  for (const [index, { file }] of clips.entries()) await download(window, url(index), file);
  for (const [index, { audio, video }] of clips.entries()) {
    assert.deepEqual(readVideoNetworkSource(play(window, audio, video).video, window), { url: url(index), kind: 'direct' });
  }
});

test('a file read as array buffers is matched, and the widget hears about it once', async () => {
  const { window } = fixture();
  const { audio, video, file } = clip(1);
  await new window.Response(url('whole'), [file]).arrayBuffer();
  const changes = [];
  window.addEventListener(videoNetworkChangeEvent, event => changes.push(event.detail));
  const player = play(window, Buffer.concat([audio, video]));
  player.buffers[0].appendBuffer(new Uint8Array(fragment(video)));
  assert.deepEqual(readVideoNetworkSource(player.video, window), { url: url('whole'), kind: 'direct' });
  assert.equal(changes.at(-1), player.video.currentSrc);
  assert.equal(changes.length, 2);
});

test('separate tracks, mixed files and unknown audio never identify a whole video', async () => {
  const { window } = fixture();
  const first = clip(1);
  const second = clip(2);
  await download(window, url('first'), first.file);
  await download(window, url('second'), second.file);
  const unknown = play(window, samples(99, 4000), first.video);
  assert.equal(readVideoNetworkSource(unknown.video, window), undefined);
  assert.equal(readVideoNetworkSource(play(window, second.audio, first.video).video, window), undefined);
  const spliced = play(window, Buffer.concat([first.audio, first.video]));
  spliced.buffers[0].appendBuffer(new Uint8Array(fragment(second.video)));
  assert.equal(readVideoNetworkSource(spliced.video, window), undefined);
});

test('a fragmented track or a stream segment is not a whole video', async () => {
  for (const file of [mp4(fragmentedHeader, clip(1).video), fragment(clip(1).video)]) {
    const { window } = fixture();
    await download(window, url('track'), file);
    assert.equal(readVideoNetworkSource(play(window, clip(1).video).video, window), undefined);
  }
});

test('repeated or silent bytes do not match', async () => {
  const { window } = fixture();
  const silence = Buffer.alloc(8000, 'quiet');
  await download(window, url('silent'), mp4(plainHeader, silence));
  assert.equal(readVideoNetworkSource(play(window, silence).video, window), undefined);
});

test('the same video requested again uses the newer address', () => {
  const files = createWholeVideoFiles();
  const { file, video } = clip(1);
  for (const id of ['old', 'new']) files.add(url(id), {}, file);
  assert.equal(files.sourceOf(fragment(video)), url('new'));
  assert.equal(files.sourceOf(fragment(video), url('old')), url('old'));
});

test('kept bytes stay bounded and stop with the observer', async () => {
  const files = createWholeVideoFiles({ maxFileBytes: 30_000, maxBytes: 50_000 });
  const clips = [1, 2, 3].map(clip);
  clips.forEach(({ file }, index) => files.add(url(index), {}, file));
  assert.equal(files.sourceOf(fragment(clips[0].video)), undefined);
  assert.equal(files.sourceOf(fragment(clips[2].video)), url(2));
  files.clear();
  assert.equal(files.empty, true);

  const { stop, window } = fixture();
  const read = window.ReadableStreamDefaultReader.prototype.read;
  stop();
  assert.notEqual(window.ReadableStreamDefaultReader.prototype.read, read);
  await download(window, url('after'), clips[0].file);
  assert.equal(readVideoNetworkSource(play(window, clips[0].video).video, window), undefined);
});
