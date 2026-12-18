export function isCompletedDownload(download) {
  return download?.status === 'completed'
    || (download?.status == null && typeof download?.downloaded_at === 'string' && download.downloaded_at.trim() !== '');
}
