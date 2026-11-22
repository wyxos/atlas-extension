import { readFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('chrome-web-store/manifest.json', dist), 'utf8'));
const desktop = JSON.parse(await readFile(new URL('chrome-web-store/atlas-desktop-compatibility.json', dist), 'utf8'));
const { version } = manifest;
if (process.env.GITHUB_REF !== `refs/tags/v${version}` || desktop.channel !== 'stable') {
  throw new Error('The Stable package version must match the release tag.');
}

const publisherId = required('PUBLISHER_ID');
const itemId = required('ITEM_ID');
if (!/^[a-f0-9-]{36}$/.test(publisherId) || !/^[a-p]{32}$/.test(itemId)) {
  throw new Error('Invalid Chrome Web Store publisher or item ID.');
}

const { access_token: token } = await request('Authorize', 'https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: required('CLIENT_ID'),
    client_secret: required('CLIENT_SECRET'),
    refresh_token: required('REFRESH_TOKEN'),
  }),
});
if (!token) throw new Error('Google did not return a publishing access token.');

const base = 'https://chromewebstore.googleapis.com';
const item = `v2/publishers/${publisherId}/items/${itemId}`;
const headers = { Authorization: `Bearer ${token}` };
const status = await request('Check listing', `${base}/${item}:fetchStatus`, { headers });
const published = status.publishedItemRevisionStatus;
const submitted = status.submittedItemRevisionStatus;
if (status.itemId !== itemId || !published || status.takenDown) {
  throw new Error('Publish the first unlisted release in the Developer Dashboard before using this workflow.');
}

if (hasVersion(published, version) || (submitted?.state === 'PENDING_REVIEW' && hasVersion(submitted, version))) {
  console.log(`Atlas Extension ${version} is already published or in review.`);
} else {
  if (submitted && ['PENDING_REVIEW', 'APPROVED', 'STAGED'].includes(submitted.state)) {
    throw new Error('The store already has an active submission. Retry after that submission is resolved.');
  }

  const upload = await request('Upload package', `${base}/upload/${item}:upload`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/zip' },
    body: await readFile(new URL('chrome-web-store.zip', dist)),
  });
  if (upload.uploadState !== 'SUCCEEDED' || upload.crxVersion !== version || upload.itemId !== itemId) {
    throw new Error('Google has not confirmed this package version. Check the Package tab before retrying.');
  }

  const submission = await request('Submit for publication', `${base}/${item}:publish`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
  });
  if (submission.itemId !== itemId || !['PENDING_REVIEW', 'PUBLISHED'].includes(submission.state)) {
    throw new Error('Google returned an unexpected submission state. Check the Developer Dashboard.');
  }
  console.log(`Atlas Extension ${version} store status: ${submission.state}.`);
}

function hasVersion(revision, expectedVersion) {
  return revision.distributionChannels?.some(({ crxVersion }) => crxVersion === expectedVersion);
}

function required(key) {
  const name = `CHROME_WEB_STORE_${key}`;
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for Chrome Web Store publishing.`);
  return value;
}

async function request(operation, url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90_000) });
  if (!response.ok) {
    throw new Error(`${operation} failed (HTTP ${response.status}). Check the store dashboard and API setup.`);
  }
  return response.json();
}
