import { normalizeSessionUrl } from './request-session-capture.js';

export function withReactionNetworkSource(message, capture, scope) {
  const asset = message.asset;
  if (!asset) return message;
  const { networkMediaCandidate } = asset;
  const original = { ...asset };
  delete original.networkMediaCandidate;
  delete original.networkMediaKind;
  const url = normalizeSessionUrl(networkMediaCandidate?.url);
  const kind = networkMediaCandidate?.kind;
  if (asset.type !== 'video' || !url || url === normalizeSessionUrl(message.referrerUrl)
    || !['direct', 'manifest'].includes(kind) || !capture.observedUrl(scope.tabId, url, scope)) {
    return { ...message, asset: original };
  }
  // The shared listing URL cannot serve as the identity for two different clips.
  delete original.matchIdentity;
  return { ...message, asset: { ...original, source: url, networkMediaKind: kind } };
}
