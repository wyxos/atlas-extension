import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserPageContext } from '../src/content/browser-page-context.js';
import { applyImageQuery } from '../src/content/image-query.js';
import { linkImageQuery as rule } from './fixtures/gallery-adapters.js';

test('a known image address asks for its largest version', () => {
  assert.equal(applyImageQuery('https://pbs.twimg.com/media/fixture?format=webp&name=small', rule),
    'https://pbs.twimg.com/media/fixture?format=webp&name=4096x4096');
});

test('other images keep their address', () => {
  for (const source of [
    'https://pbs.twimg.com/media/fixture.jpg',
    'https://pbs.twimg.com/media/fixture?format=jpg&name=4096x4096',
    'https://pbs.twimg.com/profile_images/fixture?name=small',
    'https://media.example.test/media/fixture?name=small',
    'http://pbs.twimg.com/media/fixture?name=small',
  ]) assert.equal(applyImageQuery(source, rule), source);
  assert.equal(applyImageQuery('https://pbs.twimg.com/media/fixture?name=small', null), 'https://pbs.twimg.com/media/fixture?name=small');
});

test('the image rule holds while a viewer changes the page path, and ends with the provider', async () => {
  const waiting = [];
  const context = createBrowserPageContext({ resolve: ({ pages }) => new Promise(resolve => {
    waiting.push(imageQuery => resolve({ pages: [{ url: pages[0].url, imageQuery }] }));
  }) });
  const open = path => context.refresh({ url: `https://x.example.test${path}` });
  const first = open('/user/status/42/photo/1');
  waiting.shift()(rule);
  await first;
  const second = open('/user/status/42/photo/2');
  assert.deepEqual(context.imageQuery(), rule);
  waiting.shift()(rule);
  await second;
  const home = open('/home');
  waiting.shift()(undefined);
  await home;
  assert.equal(context.imageQuery(), null);
  const again = open('/user/status/42');
  waiting.shift()(rule);
  await again;
  context.invalidate();
  assert.equal(context.imageQuery(), null);
});
