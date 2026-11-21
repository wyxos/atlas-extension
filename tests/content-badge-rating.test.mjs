import assert from 'node:assert/strict';
import test from 'node:test';
import { createBadgeRatingAction } from '../src/content/badge-rating-action.js';
import { mergeAssetState } from '../src/content/asset-state.js';

test('draft ratings wait for a reaction and clear only when the matching rating is confirmed', async () => {
  const source = 'https://example.test/media.png';
  let state = {};
  const rated = [];
  const update = (_id, patch) => { state = mergeAssetState(state, patch); };
  const action = createBadgeRatingAction({
    assetsById: { get: () => ({ source }) },
    badgeStatesById: { get: () => state },
    updateBadgeState: update,
    updateBadgeStateBySource: update,
    reportFailure: assert.fail,
    markSaved: () => {},
    saveRating: async request => {
      rated.push(request);
      return { file: { id: request.fileId, content_rating: request.contentRating, content_rating_revision: 66 } };
    },
  });

  await action({ id: 'asset-1', contentRating: 'sketchy' });
  assert.equal(state.draftRating, 'sketchy');
  assert.deepEqual(rated, []);
  update('asset-1', { file: { id: 1 }, reaction: 'like' });
  assert.equal(state.draftRating, 'sketchy');
  update('asset-1', { file: { id: 1, content_rating: 'sketchy', content_rating_revision: 65 } });
  assert.equal(state.draftRating, null);
  await action({ id: 'asset-1', contentRating: 'nsfw' });
  assert.deepEqual(rated, [{ fileId: 1, contentRating: 'nsfw' }]);
  update('asset-1', { file: { id: 1, content_rating: 'sketchy', content_rating_revision: 65 } });
  update('asset-1', { file: { id: 1 }, download: { status: 'completed' } });
  assert.equal(state.file.content_rating, 'nsfw');
  assert.equal(state.isRatingSaving, false);
});
