import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

const images = ['test-pattern', 'poster', 'mandelbrot'];

test('the asset sheet shows the chosen asset payload with links that open a new tab', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture inspects requests against the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'asset-sheet', settings, viewport: { width: 1920, height: 1000 } });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  page.setDefaultTimeout(15_000);
  const url = atlas.fixtures.url('/pages/three-images.html');
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Three images</title>${
    images.map(name => `<img src="/media/${name}.png" style="display:block;width:300px;height:auto;margin:20px">`).join('')}` }));
  await page.goto(url);
  await page.locator('.atlas-asset-sheet-count').filter({ hasText: '3' }).waitFor();
  await page.locator('.atlas-asset-sheet-trigger').click();
  const sheet = page.getByRole('dialog', { name: /Recognized assets/ });
  const json = sheet.getByRole('region', { name: 'Payload JSON' });
  await json.getByRole('link', { name: /test-pattern\.png/ }).first().waitFor();
  await page.waitForTimeout(300);

  for (const [width, expected] of [[1920, 960], [1000, 640], [390, 390]]) {
    await page.setViewportSize({ width, height: 1000 });
    const box = await sheet.boundingBox();
    assert.equal(Math.round(box.width), expected);
    const payload = await json.boundingBox();
    assert.equal(Math.round(payload.y + payload.height), 1000, `the payload reaches the bottom at ${width}px`);
    assert.equal(await json.evaluate(element => element.scrollWidth - element.clientWidth), 0);
    const covered = await sheet.evaluate((element) => {
      const { left, width: size, height } = element.getBoundingClientRect();
      const root = element.getRootNode();
      for (let x = left + 5; x < left + size; x += 20) {
        for (let y = 5; y < height; y += 20) {
          if (document.elementFromPoint(x, y) !== root.host || !element.contains(root.elementFromPoint(x, y))) return [x, y];
        }
      }
      return null;
    });
    assert.equal(covered, null, `nothing on the page covers the sheet at ${width}px`);
    if (settings.artifactDir) await page.screenshot({ path: `${settings.artifactDir}/asset-sheet-${width}.png` });
  }
  await page.setViewportSize({ width: 1920, height: 1000 });

  // Quick changes settle on the last choice instead of reporting a busy page.
  const cards = sheet.locator('.atlas-asset-sheet-item-meta');
  await cards.nth(1).click();
  await cards.nth(0).click();
  await cards.nth(2).click();
  await json.getByRole('link', { name: /mandelbrot\.png/ }).first().waitFor();
  assert.equal(await sheet.getByRole('alert').count(), 0);
  await sheet.getByRole('combobox', { name: 'Reaction' }).selectOption('funny');
  await json.getByText('"funny"').waitFor();
  assert.equal(JSON.parse(await json.innerText()).body.type, 'funny');

  const opened = atlas.context.waitForEvent('page');
  await json.getByRole('link', { name: /mandelbrot\.png/ }).first().click();
  const tab = await opened;
  await tab.waitForURL(/\/media\/mandelbrot\.png$/);
  assert.match(page.url(), /three-images\.html$/);
  await page.bringToFront();
  assert.equal(await sheet.isVisible(), true);

  const reacted = atlas.desktop.nextReaction();
  await sheet.getByRole('button', { name: 'Like', exact: true }).nth(1).click();
  assert.match((await reacted).body.asset_url, /poster\.png$/);
  assert.deepEqual(atlas.desktop.unexpected, []);
});
