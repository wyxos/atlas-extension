// "save" downloads the file without writing or changing its reaction.
const reactionTypes = new Set(['love', 'like', 'funny', 'blacklist', 'save']);
export const ratings = new Set(['sfw', 'sketchy', 'nsfw']);
const downloadActions = new Set(['queue', 'skip', 'force']);

export function validateReaction(body) {
  if (!body || typeof body.asset_url !== 'string' || typeof body.type !== 'string') return 'The reaction request is invalid.';
  if (!httpUrl(body.asset_url)) return 'Asset URL must use HTTP or HTTPS.';
  if (body.referrer_url != null && !httpUrl(body.referrer_url)) return 'Referrer URL must use HTTP or HTTPS.';
  if (!reactionTypes.has(body.type)) return 'The reaction type is not supported.';
  if (body.content_rating !== undefined && !ratings.has(body.content_rating)) return 'The content rating is invalid.';
  if (!downloadActions.has(body.download_action ?? 'queue')) return 'The download action is not supported.';
  if ((body.cookies?.length ?? 0) > 300) return 'A request may contain at most 300 cookies.';
  return null;
}

function httpUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return ['http:', 'https:'].includes(url.protocol) && url.hostname !== '';
  } catch {
    return false;
  }
}
