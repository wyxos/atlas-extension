import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { linkImageQuery, linkSpec } from '../fixtures/gallery-adapters.js';

const origin = 'https://x.example.test';
const root = path.resolve(import.meta.dirname, '../..');
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const photo = (index, size = '4096x4096') => `https://pbs.twimg.com/media/fixture-${index}?format=jpg&name=${size}`;
const link = index => `${origin}/user/status/42/photo/${index}`;

test('link galleries', { timeout: 60_000 }, async t => {
  const executablePath = process.env.ATLAS_E2E_BROWSER_EXECUTABLE;
  const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : 'chromium' });
  t.after(() => browser.close());

  // Images outside the visible part of the list are added when they scroll in.
  async function open(t, { count = 6, path: pagePath = '/user/status/42', viewer = null, extra = '', lazy = true, stuck = 0 } = {}) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    t.after(() => page.close());
    await page.route('https://pbs.twimg.com/**', route => route.fulfill({ body: pixel, contentType: 'image/png' }));
    await page.route(`${origin}/**`, route => {
      const { pathname } = new URL(route.request().url());
      return pathname.startsWith('/src/')
        ? route.fulfill({ path: path.join(root, pathname), contentType: 'text/javascript' })
        : route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>
          #list { display: flex; width: 700px; overflow-x: auto; } #list > div { flex: 0 0 320px; height: 240px; }
          .shown { position: relative; width: 300px; height: 220px; background-size: cover; } .shown img { opacity: 0; }
          img { width: 300px; height: 220px; } [role=dialog] { position: fixed; inset: 0; background: #000; }</style>
          <article id="quote"><div role="link"><a href="/user/status/42/photo/1"><img src="${photo(1, 'small')}"></a></div></article>
          <article id="post"><div id="list"></div>${extra}</article>` });
    });
    await page.goto(origin + pagePath);
    await page.evaluate(({ count, viewer, lazy, stuck, linkSpec, linkImageQuery }) => {
      const list = document.querySelector('#list');
      const source = (index, size) => `https://pbs.twimg.com/media/fixture-${index}?format=jpg&name=${size}`;
      for (let index = 1; index <= count; index += 1) {
        const slot = document.createElement('div');
        slot.innerHTML = `<a href="/user/status/42/photo/${index}?ref=fixture"><div data-testid="tweetPhoto"></div></a>`;
        const show = () => { if (index !== stuck) slot.querySelector('[data-testid]').innerHTML =
          `<div class="shown" style='background-image: url("${source(index, 'small')}")'><img src="${source(index, 'small')}"></div>`; };
        if (lazy) new globalThis.IntersectionObserver(([entry]) => { if (entry.isIntersecting) show(); }, { root: list }).observe(slot);
        else show();
        list.append(slot);
      }
      if (viewer !== null) {
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.innerHTML = `<div aria-roledescription="carousel"><ul>${Array.from({ length: viewer }, (_, index) =>
          `<li>${index < 3 ? `<img src="${source(index + 1, 'large')}">` : ''}</li>`).join('')}</ul></div>`;
        document.body.append(dialog);
      }
      globalThis.profile = () => ({ url: globalThis.location.href, provider: 'fixture', profileVersion: '1', identity: null,
        galleryKey: '42', gallery: linkSpec, imageQuery: linkImageQuery });
      globalThis.chrome = { runtime: { sendMessage: (message, done) => {
        const reply = { ok: true, payload: { pages: [globalThis.profile()] } };
        done?.(reply);
        return Promise.resolve(reply);
      } } };
    }, { count, viewer, lazy, stuck, linkSpec, linkImageQuery });
    await page.waitForFunction(() => document.querySelector('#list img'));
    return page;
  }
  const collect = (page, selector) => page.evaluate(async selector => {
    const { browserPageContext } = await import('/src/content/browser-page-context.js');
    const { describeAssetElement } = await import('/src/content/assets.js');
    const { collectAssetBatchItems, resolveAssetBatchContext } = await import('/src/content/batch-providers/index.js');
    await browserPageContext.refresh({ url: globalThis.location.href, documentContext: document });
    const element = document.querySelector(selector);
    const asset = describeAssetElement(element);
    const context = resolveAssetBatchContext({ element });
    if (!context) return { asset, context: null };
    const result = { asset, rootTag: context.root.tagName, items: [] };
    try { await collectAssetBatchItems(context, { onItem: item => { globalThis.onCollect?.(result.items.length); result.items.push(item); } }); }
    catch (error) { result.error = error.code; }
    result.scroll = document.querySelector('#list').scrollLeft;
    return result;
  }, selector);
  const allPhotos = count => Array.from({ length: count }, (_, index) => [photo(index + 1), link(index + 1)]);
  const pairs = result => result.items.map(item => [item.asset.source, item.referrerUrl]);

  await t.test('collects every photo in order from the post page and returns to its place', async t => {
    const page = await open(t);
    assert.ok(await page.locator('#list img').count() < 6);
    await page.evaluate(() => { document.querySelector('#list').scrollLeft = 40; });
    const result = await collect(page, '#post img');
    assert.equal(result.error, undefined);
    assert.deepEqual(result.asset, { linkUrl: `${link(1)}?ref=fixture`, resolution: null, source: photo(1), type: 'image' });
    assert.deepEqual(pairs(result), allPhotos(6));
    assert.equal(result.items[0].source, 'x.example.test');
    assert.equal(result.scroll, 40);
  });

  await t.test('collects every photo from the fullscreen viewer without moving it', async t => {
    const page = await open(t, { path: '/user/status/42/photo/2', viewer: 6 });
    const result = await collect(page, '[role=dialog] li:nth-child(2) img');
    assert.equal(result.asset.source, photo(2));
    assert.equal(result.rootTag, 'DIV');
    assert.deepEqual(pairs(result), allPhotos(6));
    assert.equal(new URL(page.url()).pathname, '/user/status/42/photo/2');
    assert.equal((await collect(page, '#post img')).asset, null, 'Photos behind the viewer keep their link badge');
  });

  await t.test('continues while the viewer shows another photo and stops on another post', async t => {
    const page = await open(t, { path: '/user/status/42/photo/1', viewer: 6, lazy: false });
    await page.evaluate(() => { globalThis.onCollect = index => { if (index === 1) globalThis.history.replaceState(null, '', '/user/status/42/photo/2'); }; });
    assert.deepEqual(pairs(await collect(page, '[role=dialog] img')), allPhotos(6));
    await page.evaluate(() => { globalThis.onCollect = index => { if (index === 1) globalThis.history.replaceState(null, '', '/user/status/421'); }; });
    const changed = await collect(page, '[role=dialog] img');
    assert.equal(changed.error, 'BATCH_POST_CHANGED');
  });

  await t.test('reports a photo that never loads', async t => {
    const page = await open(t, { stuck: 5 });
    const result = await collect(page, '#post img');
    assert.equal(result.error, 'BATCH_INCOMPLETE');
    assert.equal(result.items.length, 4);
  });

  await t.test('offers no batch for a single photo, a video or a longer viewer', async t => {
    const single = await collect(await open(t, { count: 1 }), '#post img');
    assert.deepEqual(single, { asset: null, context: null });
    for (const extra of ['<video></video>', '<div data-testid="tweetPhoto"><img></div>']) {
      assert.equal((await collect(await open(t, { extra }), '#post img')).context, null);
    }
    const page = await open(t, { path: '/user/status/42/photo/1', viewer: 7 });
    assert.equal((await collect(page, '[role=dialog] img')).context, null);
  });

  await t.test('a video in a quoted post does not matter', async t => {
    const page = await open(t, { extra: '<div role="link"><video></video><a href="/other/status/7/photo/1"><img></a></div>' });
    assert.deepEqual(pairs(await collect(page, '#post img')), allPhotos(6));
  });
});
