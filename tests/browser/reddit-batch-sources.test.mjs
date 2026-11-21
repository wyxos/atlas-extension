import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { slotSpec } from '../fixtures/gallery-adapters.js';

const origin = 'https://gallery.example.test';
const root = path.resolve(import.meta.dirname, '../..');
const media = path.join(root, 'tests/e2e/fixtures/media');

test('Reddit-style batch uses the displayed image of each slide in the lightbox and inline', { timeout: 30_000 }, async t => {
  const executablePath = process.env.ATLAS_E2E_BROWSER_EXECUTABLE;
  const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(`${origin}/**`, async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/post') return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>
        img { width: 160px; height: 90px; }
        #viewer figure > img, #inline zoomable-img { display: none; }
      </style>
      <main id="inline"></main>
      <div id="viewer"><gallery-carousel post-id="t3_fixture"></gallery-carousel></div>` });
    if (/^\/src\/[\w/-]+\.js$/.test(pathname)) {
      return route.fulfill({ path: path.join(root, pathname), contentType: 'text/javascript' });
    }
    if (pathname === '/poster.png' || pathname === '/test-pattern.png') {
      return route.fulfill({ path: path.join(media, pathname), contentType: 'image/png' });
    }
    return route.abort();
  });
  await page.goto(`${origin}/post#lightbox`);
  const result = await page.evaluate(async gallery => {
    const { collectAssetBatchItems, resolveAssetBatchContext } = await import('/src/content/batch-providers/index.js');
    const carousel = document.querySelector('gallery-carousel');
    const shadow = carousel.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<faceplate-carousel></faceplate-carousel><button aria-label="Previous page"></button><button aria-label="Next page"></button><slot name="page-1"></slot><slot name="page-2"></slot><slot name="page-3"></slot>';
    const position = shadow.querySelector('faceplate-carousel');
    const previous = shadow.querySelector('[aria-label="Previous page"]');
    const next = shadow.querySelector('[aria-label="Next page"]');
    const indices = [1, 2, 3];
    carousel.innerHTML = indices.map(index => `<li slot="page-${index}"><figure>
      <img src="/poster.png?slide=${index}">
      <div><zoomable-img><img src="/test-pattern.png?slide=${index}"></zoomable-img></div>
    </figure></li>`).join('');
    const previews = [...carousel.querySelectorAll('figure > img')];
    const originals = [...carousel.querySelectorAll('zoomable-img img')];
    let selected = 2;
    const clicks = [];
    function select(index) {
      selected = index;
      previous.disabled = index === 1;
      next.disabled = index === 3;
      previews.forEach((image, offset) => {
        const pageNumber = offset + 1;
        const preview = `/poster.png?slide=${pageNumber} 320w`;
        image.srcset = pageNumber === index ? `${preview}, /poster.png?slide=${pageNumber}&width=480 480w` : preview;
      });
      position.setAttribute('current-aria-live-msg', `Item ${index} of 3`);
    }
    function navigate(offset) {
      queueMicrotask(() => {
        select(selected + offset);
        clicks.push(selected);
      });
    }
    previous.addEventListener('click', () => navigate(-1));
    next.addEventListener('click', () => navigate(1));
    select(2);
    const contextFor = element => resolveAssetBatchContext({
      element,
      pageContext: { url: globalThis.location.href, provider: 'fixture', galleryKey: 'fixture', gallery },
    });
    const fullSize = await collectAssetBatchItems(contextFor(originals[1]));
    const restored = { clicks: [...clicks], selected };
    document.querySelector('#inline').append(carousel);
    const inline = await collectAssetBatchItems(contextFor(previews[1]));
    return { fullSize: fullSize.map(item => item.asset.source), inline: inline.map(item => item.asset.source), restored };
  }, { ...slotSpec, mediaHosts: ['gallery.example.test'] });

  assert.deepEqual(result.fullSize, [1, 2, 3].map(index => `${origin}/test-pattern.png?slide=${index}`));
  assert.deepEqual(result.inline, [1, 2, 3].map(index => `${origin}/poster.png?slide=${index}&width=480`));
  assert.deepEqual(result.restored, { clicks: [1, 2, 3, 2], selected: 2 });
});
