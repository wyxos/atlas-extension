import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchAssetStatuses, postAssetReaction } from '../src/background/desktop-api.js';
import { withReactionNetworkSource } from '../src/background/reaction-network-source.js';
import { createRequestSessionCapture } from '../src/background/request-session-capture.js';
import { decorateAssetWithMatchIdentity, statusMatchItemForAsset } from '../src/content/asset-match-runtime.js';
import { createStatusCheckQueue } from '../src/content/status-checks.js';

const domain = 'site.test';
const page = 'https://site.test/watch?id=7&tracking=old';
const first = 'https://cdn.test/clip/master.m3u8?signature=first';
const fresh = 'https://cdn.test/clip/master.m3u8?signature=fresh';
const scope = { tabId: 1, frameId: 0, documentId: 'current' };

function profile(matchBy, param) {
  const matching = { matchBy, cleanup: { query: { mode: 'strip-selected', params: [param] } } };
  return { version: 3, domains: [domain], profiles: [{ domain, asset: { matching } }] };
}

function widget(url, preferences, pageUrl = page) {
  return decorateAssetWithMatchIdentity({
    asset: { type: 'video', source: pageUrl, statusSource: url },
    pageUrl, siteDomain: domain, preferences,
  });
}

function submit(url, preferences, observed = true) {
  const capture = createRequestSessionCapture();
  if (observed) {
    capture.observe({ ...scope, method: 'GET', requestId: '1', url, type: 'xmlhttprequest' });
    capture.complete({ requestId: '1', statusCode: 200 });
  }
  const { asset } = withReactionNetworkSource({
    referrerUrl: page,
    asset: { ...widget(url, preferences), networkMediaCandidate: { kind: 'manifest', url } },
  }, capture, scope);
  return postAssetReaction({
    asset, preferences, reactionType: 'like', referrerUrl: page,
    transport: { reaction: (_client, body) => body },
  });
}

for (const [mode, parameter, expected] of [
  ['referrer', 'tracking', 'https://site.test/watch?id=7'],
  ['source', 'signature', 'https://cdn.test/clip/master.m3u8'],
]) {
  test(`reopening a signed stream uses the saved ${mode} rule and downloads retain the current signature`, async () => {
    const preferences = profile(mode, parameter);
    const saved = submit(first, preferences);
    assert.equal(saved.match_identity.match_by, mode);
    assert.equal(saved.match_identity.match_url, expected);
    assert.notEqual(saved.match_identity.rule_digest, saved.referrer_match_identity.rule_digest);
    const next = submit(fresh, preferences);
    assert.deepEqual(next.match_identity, saved.match_identity);
    assert.equal(next.asset_url, fresh);
    assert.equal(next.metadata.network_media_kind, 'manifest');

    const reopened = widget(fresh, preferences, page.replace('old', 'new'));
    const state = { reaction: 'like', download: { status: 'queued' } };
    const applied = [];
    let requestedIdentity;
    const queue = createStatusCheckQueue({
      applyAssetState: (url, value) => applied.push({ url, value }),
      clearAssetState() {}, applyOpenCounts() {}, applyReferrerState() {}, clearReferrerState() {},
      fetchAssetStatuses: request => fetchAssetStatuses({
        ...request,
        transport: { assetStatuses: (_client, body) => {
          const [{ lookup_id, ...identity }] = body.match_items;
          requestedIdentity = identity;
          return { assets: {}, matches: { [lookup_id]: state } };
        } },
      }),
      windowRef: { setTimeout: queueMicrotask },
    });
    queue.queueAssetStatusCheck(fresh, { fallbackSource: reopened.source, matchItem: statusMatchItemForAsset(reopened, 'asset') });
    await new Promise(resolve => globalThis.setImmediate(resolve));
    assert.deepEqual(requestedIdentity, saved.match_identity);
    assert.deepEqual(applied, [{ url: fresh, value: state }]);
  });
}

test('default stream matching separates clips and never persists an unobserved candidate', () => {
  const other = first.replace('/clip/', '/other/');
  assert.equal(submit(first).match_identity.match_url, first);
  assert.equal(submit(other).match_identity.match_url, other);
  assert.notDeepEqual(widget(first).matchIdentity, widget(other).matchIdentity);
  const fallback = submit(first, undefined, false);
  assert.equal(fallback.asset_url, page);
  assert.equal(fallback.match_identity, undefined);
});
