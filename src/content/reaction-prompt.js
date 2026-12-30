import { isCompletedDownload } from '../shared/completed-download.js';
import { reactionOptions, reactionStatusLabel } from './reaction-options.js';

/**
 * What a reaction asks first, or null when it can go ahead. A checked gallery
 * is a batch: the state of one item says nothing about the others.
 */
export function reactionPrompt({ assetUrl, currentReaction, nextReaction, state }) {
  const request = { assetUrl, currentReaction, nextReaction };
  const download = state.batch?.checked ? null : state.download;
  if (isCompletedDownload(download)) {
    return { ...request, kind: 'downloaded', downloadedAt: download.downloaded_at ?? null, listed: download.transfer_id != null };
  }
  if (download?.status === 'failed') {
    return { ...request, kind: 'failed', error: download.error ?? null, progress: download.progress_percent ?? 0, resumable: download.resumable === true };
  }
  return currentReaction === null ? null : { ...request, kind: 'update' };
}

/** The words for a prompt. `now` decides whether a date needs its year. */
export function reactionPromptText(request, now = new Date()) {
  const next = reactionOptions.find(option => option.type === request?.nextReaction)?.label ?? 'reaction';
  if (request?.kind === 'downloaded' || request?.kind === 'failed') {
    const change = request.currentReaction && request.currentReaction !== request.nextReaction
      ? `Your reaction changes from ${reactionStatusLabel(request.currentReaction)} to ${next}.` : '';
    const description = request.kind === 'downloaded'
      ? [downloadedOn(request.downloadedAt, now), request.listed && 'Downloading again replaces its entry in Downloads.']
      : [sentence(request.error), request.progress > 0 && `It stopped at ${request.progress}%.`];
    return {
      title: request.kind === 'downloaded' ? 'Already downloaded' : 'Download failed',
      description: [...description, change].filter(Boolean).join(' '),
      reactOnly: 'React only',
      download: request.kind === 'downloaded' ? 'Download again' : request.resumable ? 'Resume' : 'Restart',
    };
  }
  return {
    title: 'Update reaction?',
    description: `The current reaction is ${reactionStatusLabel(request?.currentReaction)}. Change it to ${next} and choose whether to download the asset again.`,
    reactOnly: 'Update reaction only',
    download: 'React + redownload',
  };
}

function sentence(value) {
  const text = value?.trim();
  return text && !/[.!?]$/.test(text) ? `${text}.` : text;
}

function downloadedOn(value, now) {
  const date = new Date(value ?? Number.NaN);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' };
  return `Downloaded on ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year })}.`;
}
