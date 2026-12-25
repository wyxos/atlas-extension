import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

const provider = 'synthetic-gallery';
const origin = 'https://gallery.example.test';
const gallery = { kind: 'thumbnails', imageSelector: 'img', navigationSelector: 'button', previousLabel: 'Previous',
  nextLabel: 'Next', indexParameter: 'file', sourceMode: 'src', thumbnailSelector: 'section img',
  thumbnailButtonSelector: 'button', thumbnailContainerSelector: 'section', thumbnailContainerText: 'all images' };
const itemCount = 5;

test('repeated shortcuts during a gallery collection stay silent and the tab still closes', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture resolves a synthetic gallery in the isolated Desktop mock.');
  const atlas = await launchAtlas({
    name: 'gallery-repeat-reaction', settings,
    desktopMockOptions: { resolveBrowserPage: async ({ url }) => url.startsWith(`${origin}/post`)
      ? { provider, profileVersion: '1', galleryKey: 'post', gallery } : null },
  });
  t.after(() => atlas.close());
  await atlas.pair();
  await atlas.evaluateInWorker(name => globalThis.chrome.storage.local.set({ atlasExtensionBatchProviders: { [name]: true } }), provider);

  const page = await atlas.context.newPage();
  await page.route(`${origin}/**`, async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/post') return route.fulfill({ contentType: 'text/html', body: galleryPage() });
    const colour = `hsl(${Number(/\d+/.exec(pathname)?.[0] ?? 0) * 70} 60% 40%)`;
    return route.fulfill({ contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="${colour}"/></svg>` });
  });
  await page.goto(`${origin}/post?file=1`);
  const badge = page.locator('[data-atlas-asset-badge="true"]').first();
  await badge.getByRole('button', { name: 'Widget options' }).click();
  const dialog = page.locator('dialog[data-atlas-widget-settings]').getByRole('dialog', { name: 'Widget options' });
  await dialog.getByRole('checkbox', { name: 'Batch mode' }).and(page.locator(':checked')).waitFor();
  await dialog.locator('.atlas-widget-close-tab').getByRole('radio', { name: 'After download queues' }).check();
  await dialog.locator('input[value="after_queue"]:checked:not([aria-disabled])').waitFor();
  await dialog.getByRole('button', { name: 'Close widget options' }).click();
  await dialog.waitFor({ state: 'hidden' });

  const closed = page.waitForEvent('close', { timeout: 20_000 });
  const box = await page.locator('main > img').boundingBox();
  await page.keyboard.down('Alt');
  for (let press = 0; press < 5; press += 1) {
    await page.mouse.click(box.x + 60, box.y + 60);
    await delay(120);
  }
  await page.keyboard.up('Alt');
  await closed;

  const batches = atlas.desktop.log.filter(entry => entry.path === '/v1/reactions/batch');
  assert.deepEqual(batches.flatMap(entry => entry.body.items.map(item => new URL(item.asset_url).pathname)),
    Array.from({ length: itemCount }, (_, index) => `/slide-${index + 1}.svg`));
  assert.equal(atlas.desktop.reactions().length, 0);
});

function galleryPage() {
  const thumbnails = Array.from({ length: itemCount }, (_, index) =>
    `<button aria-label="Select item ${index + 1}" aria-selected="${index === 0}"><img src="/thumb-${index + 1}.svg" width="40" height="30"></button>`).join('');
  return `<!doctype html><title>Synthetic gallery</title><style>body{margin:20px}main>img{display:block;width:600px;height:400px}</style>
    <main><img src="/slide-1.svg"><section>All Images ${thumbnails}</section></main>
    <script>
      const buttons = [...document.querySelectorAll('section button')];
      buttons.forEach((button, index) => button.addEventListener('click', () => {
        // Slides change slowly enough that the repeats land mid-collection.
        setTimeout(() => {
          history.replaceState(null, '', '?file=' + (index + 1));
          buttons.forEach((other, position) => other.setAttribute('aria-selected', String(position === index)));
          document.querySelector('main > img').src = '/slide-' + (index + 1) + '.svg';
        }, 250);
      }));
    </script>`;
}
