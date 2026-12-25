import { randomBytes } from 'node:crypto';
import path from 'node:path';

export function randomBasename() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return [...randomBytes(40)].map(byte => alphabet[byte % alphabet.length]).join('');
}

export function extensionFor(contentType, url) {
  const known = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp',
    'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'text/html': '.html', 'video/webm': '.webm', 'video/mp4': '.mp4',
    'audio/ogg': '.ogg', 'audio/mpeg': '.mp3' };
  const fromType = known[contentType.split(';')[0].trim()];
  return fromType ?? (path.extname(new URL(url).pathname) || '.bin');
}

export function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
