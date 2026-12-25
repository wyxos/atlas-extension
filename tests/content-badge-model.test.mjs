import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createBadgePresentation,
  createReferrerBadgePresentation,
  createBadgeStyle,
  formatResolutionLabel,
} from '../src/content/badge-model.js';

test('formats static asset badge resolution labels', () => {
  assert.equal(formatResolutionLabel({ resolution: '1280x720' }), '1280x720');
  assert.equal(formatResolutionLabel({ resolution: null }), null);
});

test('creates static asset badge positioning styles', () => {
  assert.deepEqual(createBadgeStyle(null, 4), { display: 'none' });
  assert.deepEqual(
    createBadgeStyle({ bottom: 504, left: 100, width: 320 }, 4, {}, {
      customPlacement: { xRatio: 0.25, yRatio: 0.75, mediaRect: { left: 0, top: 50, width: 420, height: 400 } },
    }),
    { display: 'flex', left: '105px', maxWidth: '312px', top: '350px', transform: 'translate(-50%, -50%)' },
  );
  assert.deepEqual(
    createBadgeStyle({
      bottom: 504,
      left: 100,
      width: 320,
    }, 4),
    {
      display: 'flex',
      left: '260px',
      maxWidth: '312px',
      top: '500px',
    },
  );
  assert.deepEqual(
    createBadgeStyle({
      bottom: 504,
      left: 100,
      width: 320,
    }, 4, { type: 'video' }),
    {
      display: 'flex',
      left: '260px',
      maxWidth: '312px',
      top: '452px',
    },
  );
  assert.deepEqual(
    createBadgeStyle({
      bottom: 504,
      left: 100,
      width: 320,
    }, 4, { type: 'image' }, { placement: 'bottom-right' }),
    {
      display: 'flex',
      left: '416px',
      maxWidth: '312px',
      top: '500px',
      transform: 'translate(-100%, -100%)',
    },
  );
});

test('creates static asset badge presentation data', () => {
  assert.deepEqual(
    createBadgePresentation({
      resolution: '640x480',
      source: 'https://example.test/art.png',
      type: 'image',
    }, null, 4),
    {
      activeReaction: null,
      batch: null,
      canDeleteFile: false,
      canOpenFile: false,
      download: null,
      file: null,
      isBusy: false,
      isDeleting: false,
      progressLabel: '',
      progressPercent: 0,
      progressTone: 'idle',
      reaction: null,
      resolutionLabel: '640x480',
      source: 'https://example.test/art.png',
      style: {
        display: 'none',
      },
      submittingReaction: null,
      timestampLabel: null,
      type: 'image',
    },
  );
});

test('formats badge state from Atlas asset status payloads', () => {
  assert.deepEqual(
    createBadgePresentation({
      resolution: null,
      source: 'https://example.test/downloaded.jpg',
      type: 'image',
    }, null, 4, {
      download: {
        downloaded_at: '2025-01-02T03:04:05',
        file_id: null,
        progress_percent: 100,
        status: 'completed',
      },
      file: {
        id: 123,
      },
      reaction: { type: 'love' },
    }),
    {
      activeReaction: 'love',
      batch: null,
      canDeleteFile: true,
      canOpenFile: true,
      download: {
        downloaded_at: '2025-01-02T03:04:05',
        file_id: null,
        progress_percent: 100,
        status: 'completed',
      },
      file: {
        id: 123,
      },
      isBusy: false,
      isDeleting: false,
      progressLabel: 'completed · 100%',
      progressPercent: 100,
      progressTone: 'success',
      reaction: 'love',
      resolutionLabel: null,
      source: 'https://example.test/downloaded.jpg',
      style: {
        display: 'none',
      },
      submittingReaction: null,
      timestampLabel: '01-02-2025 03:04:05',
      type: 'image',
    },
  );
});

test('formats active transfer stages without treating idle assets as complete', () => {
  assert.equal(
    createBadgePresentation({
      resolution: null,
      source: 'https://example.test/idle.jpg',
      type: 'image',
    }, null, 4).progressPercent,
    0,
  );

  assert.deepEqual(
    createBadgePresentation({
      resolution: null,
      source: 'https://example.test/downloading.jpg',
      type: 'image',
    }, null, 4, {
      download: {
        progress_percent: 42,
        status: 'downloading',
      },
    }),
    {
      activeReaction: null,
      batch: null,
      canDeleteFile: false,
      canOpenFile: false,
      download: {
        downloaded_at: null,
        file_id: null,
        progress_percent: 42,
        status: 'downloading',
      },
      file: null,
      isBusy: false,
      isDeleting: false,
      progressLabel: 'downloading · 42%',
      progressPercent: 42,
      progressTone: 'active',
      reaction: null,
      resolutionLabel: null,
      source: 'https://example.test/downloading.jpg',
      style: {
        display: 'none',
      },
      submittingReaction: null,
      timestampLabel: null,
      type: 'image',
    },
  );
});

test('active transfer progress takes precedence over stale downloaded timestamps', () => {
  assert.deepEqual(
    createBadgePresentation({
      resolution: null,
      source: 'https://example.test/restarted.jpg',
      type: 'image',
    }, null, 4, {
      download: {
        downloaded_at: '2025-01-02T03:04:05',
        file_id: 123,
        progress_percent: 12,
        status: 'downloading',
      },
      file: {
        id: 123,
      },
      reaction: { type: 'like' },
    }),
    {
      activeReaction: 'like',
      batch: null,
      canCancelDownload: true,
      canDeleteFile: false,
      canOpenFile: false,
      download: {
        downloaded_at: '2025-01-02T03:04:05',
        file_id: 123,
        progress_percent: 12,
        status: 'downloading',
      },
      file: {
        id: 123,
      },
      isBusy: false,
      isDeleting: false,
      progressLabel: 'downloading · 12%',
      progressPercent: 12,
      progressTone: 'active',
      reaction: 'like',
      resolutionLabel: null,
      source: 'https://example.test/restarted.jpg',
      style: {
        display: 'none',
      },
      submittingReaction: null,
      timestampLabel: null,
      type: 'image',
    },
  );
});

test('tracks clicked reaction spinner before the active state changes', () => {
  const badge = createBadgePresentation({
    resolution: null,
    source: 'https://example.test/pending.jpg',
    type: 'image',
  }, null, 4, {
    isBusy: true,
    submittingReaction: 'funny',
  });

  assert.equal(badge.activeReaction, null);
  assert.equal(badge.submittingReaction, 'funny');
  assert.equal(badge.isBusy, true);
});

test('creates batch presentation data when the page has related files', () => {
  const badge = createBadgePresentation({
    resolution: null,
    source: 'https://example.test/file-1.jpg',
    type: 'image',
  }, null, 4, {
    batch: {
      available: true,
      checked: true,
      error: 'Atlas Desktop is offline. Batch mode was not saved.',
      saving: true,
      supported: true,
    },
  });

  assert.deepEqual(badge.batch, {
    available: true,
    checked: true,
    error: 'Atlas Desktop is offline. Batch mode was not saved.',
    saving: true,
    supported: true,
  });
});

test('creates close tab mode presentation data when available', () => {
  const badge = createBadgePresentation({
    resolution: null,
    source: 'https://example.test/file-1.jpg',
    type: 'image',
  }, null, 4, {
    closeTab: {
      available: true,
      mode: 'on_complete',
    },
  });

  assert.deepEqual(badge.closeTab, {
    available: true,
    mode: 'on_complete',
    supported: true,
  });
});

test('marks blacklist as the active reaction from blacklisted state', () => {
  const badge = createBadgePresentation({
    resolution: null,
    source: 'https://example.test/blocked.jpg',
    type: 'image',
  }, null, 4, {
    blacklisted_at: '2025-01-02T03:04:05',
  });

  assert.equal(badge.activeReaction, 'blacklist');
  assert.equal(badge.timestampLabel, '01-02-2025 03:04:05');
});

test('renders structured reaction and download failures without failed zero-percent copy', () => {
  const asset = {
    resolution: null,
    source: 'https://example.test/failure.jpg',
    type: 'image',
  };
  const reactionFailure = createBadgePresentation(asset, null, 4, {
    reactionFailure: {
      errorCode: 'DESKTOP_OFFLINE',
      failureStage: 'reaction',
      message: 'Atlas Desktop is offline',
      retryable: true,
    },
  });
  const downloadFailure = createBadgePresentation(asset, null, 4, {
    reaction: { type: 'love' },
    download: {
      attempt: 3,
      error_code: 'source_not_found',
      failure_stage: 'download',
      progress_percent: 0,
      retry_disposition: 'terminal',
      retryable: false,
      status: 'failed',
      transfer_id: 42,
    },
  });

  assert.equal(reactionFailure.failureMessage, undefined);
  assert.equal(reactionFailure.reactionFailure.errorCode, 'DESKTOP_OFFLINE');
  assert.equal(downloadFailure.progressLabel, 'Reaction saved · Download failed');
  assert.equal(downloadFailure.failureMessage, 'Source file unavailable');
  assert.equal(downloadFailure.download.attempt, 3);
  assert.equal(downloadFailure.download.retry_disposition, 'terminal');
  assert.doesNotMatch(downloadFailure.progressLabel, /0%/);
});

test('renders a saved reaction separately from its retrying download', () => {
  const badge = createBadgePresentation({
    resolution: null,
    source: 'https://example.test/retrying.jpg',
    type: 'image',
  }, null, 4, {
    reaction: { type: 'like' },
    download: {
      attempt: 2,
      error_code: 'network',
      progress_percent: 37,
      retry_disposition: 'retryable',
      retryable: true,
      status: 'pending',
    },
  });

  assert.equal(badge.progressLabel, 'Reaction saved · Download retrying · Attempt 2');
  assert.equal(badge.failureMessage, undefined);
});

test('a Save downloads without claiming or highlighting a reaction', () => {
  const asset = { resolution: null, source: 'https://example.test/saved.jpg', type: 'image' };
  const submitting = createBadgePresentation(asset, null, 4, { isBusy: true, submittingReaction: 'save' });
  const retrying = createBadgePresentation(asset, null, 4, {
    reaction: null,
    download: { attempt: 2, progress_percent: 10, retry_disposition: 'retryable', status: 'pending' },
  });
  const failed = createBadgePresentation(asset, null, 4, {
    reaction: null,
    download: { error_code: 'network', progress_percent: 0, retry_disposition: 'terminal', status: 'failed' },
  });
  const queued = createBadgePresentation(asset, null, 4, {
    reaction: null,
    download: { progress_percent: 0, requested: true, status: 'queued' },
  });

  assert.equal(submitting.submittingReaction, null);
  assert.equal(submitting.activeReaction, null);
  assert.equal(retrying.progressLabel, 'Saved · Download retrying · Attempt 2');
  assert.equal(failed.progressLabel, 'Saved · Download failed');
  assert.equal(queued.activeReaction, null);
  assert.equal(queued.progressLabel, 'queued · 0%');
});

test('creates compact referrer badge presentation data', () => {
  const badge = createReferrerBadgePresentation({
    referrerUrl: 'https://www.example.test/post/123',
    resolution: '1280x720',
    source: 'https://cdn.example.test/referrer-preview.jpg',
    type: 'image',
  }, {
    bottom: 504,
    left: 100,
    width: 320,
  }, 4, {
    download: {
      downloaded_at: '2025-01-02T03:04:05',
      progress_percent: 100,
      status: 'completed',
    },
    file: {
      id: 321,
    },
    reaction: { type: 'like' },
  });

  assert.equal(badge.variant, 'referrer');
  assert.equal(badge.activeReaction, 'like');
  assert.equal(badge.progressPercent, 100);
  assert.equal(Object.hasOwn(badge, 'canOpenFile'), false);
  assert.equal(Object.hasOwn(badge, 'canDeleteFile'), false);
  assert.equal(Object.hasOwn(badge, 'progressLabel'), false);
  assert.equal(Object.hasOwn(badge, 'summary'), false);
  assert.equal(Object.hasOwn(badge, 'timestampLabel'), false);
  assert.equal(Object.hasOwn(badge, 'type'), false);
  assert.deepEqual(badge.style, {
    display: 'flex',
    height: '50px',
    left: '416px',
    maxWidth: '40px',
    top: '500px',
    transform: 'translate(-100%, -100%)',
    width: '40px',
  });
});

test('only an unfinished download of a known file can be canceled', () => {
  const presentation = (download, file = { id: 42 }) => createBadgePresentation(
    { source: 'https://example.test/art.png', type: 'image' }, null, 4, { download, file },
  );
  for (const status of ['pending', 'queued', 'downloading', 'paused']) {
    assert.equal(presentation({ status }).canCancelDownload, true);
  }
  assert.equal(presentation({ status: 'queued', file_id: 42 }, null).canCancelDownload, true);
  assert.equal(presentation({ status: 'queued' }, null).canCancelDownload, undefined);
  for (const status of ['completed', 'failed', 'canceled', null]) {
    assert.equal(presentation({ status }).canCancelDownload, undefined);
  }
});
