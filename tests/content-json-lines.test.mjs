import assert from 'node:assert/strict';
import test from 'node:test';
import { jsonLines } from '../src/content/json-lines.js';

const text = lines => lines.map(line => ' '.repeat(line.depth * 2) + line.tokens.map(token => token.text).join('')).join('\n');
const kinds = value => jsonLines(value)[0].tokens.map(token => token.kind);

test('payload lines read exactly like formatted JSON', () => {
  const payload = { method: 'POST', body: { url: 'https://example.test/a?b=1&c="2"', width: 1920, live: false, end: null,
    skipped: undefined, empty: {}, none: [], cookies: [{ name: 'a\nb' }, 'x', undefined] }, 'odd "key"': 'é' };
  assert.equal(text(jsonLines(payload)), JSON.stringify(payload, null, 2));
});

test('values carry their type for colouring', () => {
  assert.deepEqual([kinds('a'), kinds(1), kinds(true), kinds(null)], [['string'], ['number'], ['constant'], ['constant']]);
});

test('only whole web addresses become links', () => {
  const link = value => jsonLines(value)[0].tokens.find(token => token.href)?.href;
  assert.equal(link('https://example.test/a?b=1&c=2'), 'https://example.test/a?b=1&c=2');
  for (const value of ['javascript:alert(1)', 'data:text/html,x', '/v1/reactions', 'see https://example.test', 'https://']) {
    assert.equal(link(value), undefined, value);
  }
});
