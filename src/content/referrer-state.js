import { isCompletedDownload } from '../shared/completed-download.js';
import { normalizeComparableUrl } from '../shared/comparable-url.js';

const reactionTypes = new Set(['blacklist', 'funny', 'like', 'love']);
const openedElsewhereStatus = 'opened-elsewhere';
const currentPageStatus = 'current-page';

export function normalizeComparableReferrerUrl(value) {
  return normalizeComparableUrl(value);
}

export function hasAtlasReferrerState(state) {
  if (!state || typeof state !== 'object') {
    return false;
  }

  const reaction = normalizeReaction(state.reaction);

  return reaction !== null
    || hasText(state.blacklisted_at)
    || hasText(state.blacklistedAt);
}

export function resolveReferrerBadgeState({
  atlasState,
  currentPageUrl,
  openCounts,
  referrerUrl,
}) {
  if (hasAtlasReferrerState(atlasState)) {
    return atlasState;
  }
  // A saved link is informative, but should not trigger a reacted-link warning.
  if (isCompletedDownload(atlasState?.download)) {
    return { ...atlasState, referrerStatus: 'downloaded' };
  }

  const comparableReferrerUrl = normalizeComparableReferrerUrl(referrerUrl);

  if (comparableReferrerUrl === null) {
    return null;
  }

  if (comparableReferrerUrl === normalizeComparableReferrerUrl(currentPageUrl)) {
    return { referrerStatus: currentPageStatus };
  }

  if (openCountFor(openCounts, comparableReferrerUrl) > 0) {
    return { referrerStatus: openedElsewhereStatus };
  }

  return null;
}

export function shouldConfirmReferrerOpen({
  atlasState,
  currentPageUrl,
  openCounts,
  opensInSameTab = false,
  referrerUrl,
}) {
  const comparableReferrerUrl = normalizeComparableReferrerUrl(referrerUrl);
  const isCurrentPage = comparableReferrerUrl !== null
    && comparableReferrerUrl === normalizeComparableReferrerUrl(currentPageUrl);

  // Following a link to the page already in this tab only refreshes it.
  if (opensInSameTab && isCurrentPage) {
    return null;
  }

  if (hasAtlasReferrerState(atlasState)) {
    return 'reacted';
  }

  // The open-tab warning prevents duplicate tabs, which same-tab navigation cannot create.
  if (opensInSameTab || comparableReferrerUrl === null) {
    return null;
  }

  if (isCurrentPage) {
    return openCountFor(openCounts, comparableReferrerUrl) > 1 ? 'opened-elsewhere' : null;
  }

  return openCountFor(openCounts, comparableReferrerUrl) > 0 ? 'opened-elsewhere' : null;
}

function normalizeReaction(reaction) {
  if (reactionTypes.has(reaction)) {
    return reaction;
  }

  return reactionTypes.has(reaction?.type) ? reaction.type : null;
}

function openCountFor(openCounts, url) {
  if (openCounts instanceof Map) {
    return Number(openCounts.get(url) ?? 0);
  }

  return Number(openCounts?.[url] ?? 0);
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}
