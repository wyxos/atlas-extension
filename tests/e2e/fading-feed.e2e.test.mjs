import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

const feed = `<!doctype html><title>Fading feed</title><style>
  #feed { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
  .card { position: relative; height: 420px; overflow: hidden; }
  .card img { width: 100%; height: 100%; opacity: 0; transition: opacity .4s; }
</style><div id="feed"></div><script>
  let count = 0;
  globalThis.longestPause = 0;
  function addCards() {
    for (let index = 0; index < 50; index += 1) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = '<div style="height:100%"><img src="/media/test-pattern.png?' + count + '"></div>'
        + '<div><span><i></i><b></b></span></div>'.repeat(10);
      const image = card.querySelector('img');
      image.onload = () => { image.style.opacity = 1; };
      feed.append(card);
      count += 1;
    }
    if (count < 300) setTimeout(addCards, 300);
  }
  addCards();
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    globalThis.longestPause = Math.max(globalThis.longestPause, now - last);
    last = now;
  }, 20);
</script>`;

test('a long feed of fading images stays responsive and still gets widgets', { timeout: 60_000 }, async (t) => {
  const settings = e2eSettings();
  const atlas = await launchAtlas({ name: 'fading-feed', settings, viewport: { width: 1920, height: 1000 } });
  t.after(() => atlas.close());
  if (!settings.desktopUrl) await atlas.pair();

  const page = await atlas.context.newPage();
  page.setDefaultTimeout(20_000);
  const url = atlas.fixtures.url('/pages/fading-feed.html');
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: feed }));
  await page.goto(url);
  await page.waitForFunction(() => [...document.images].filter(image => image.style.opacity === '1').length === 300);
  await page.locator('[data-atlas-extension-badge-host]').first().waitFor();
  await page.waitForTimeout(1000);
  const widgets = await page.locator('[data-atlas-extension-badge-host]').count();
  assert.ok(widgets >= 10, `every visible image gets a widget, found ${widgets}`);

  const longestPause = await page.evaluate(() => globalThis.longestPause);
  t.diagnostic(`longest pause: ${Math.round(longestPause)} ms`);
  assert.ok(longestPause < 1500, `the page paused for ${Math.round(longestPause)} ms`);
});
