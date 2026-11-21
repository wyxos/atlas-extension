import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

test('declares copied Atlas browser icons in the manifest', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

  assert.deepEqual(manifest.icons, {
    16: 'icons/favicon-16x16.png',
    32: 'icons/favicon-32x32.png',
    48: 'icons/favicon-48x48.png',
    128: 'icons/icon-128.png',
  });
  assert.deepEqual(manifest.action.default_icon, {
    16: 'icons/favicon-16x16.png',
    32: 'icons/favicon-32x32.png',
    48: 'icons/favicon-48x48.png',
  });

  for (const iconPath of Object.values(manifest.icons)) {
    assert.equal(fs.existsSync(path.join(root, iconPath)), true, `${iconPath} should exist`);
  }
});

test('declares a toolbar popup for manual page scanning', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

  assert.equal(manifest.action.default_popup, 'popup.html');
});

test('declares scripting permission for post-reload loaded-tab prompts', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

  assert.deepEqual(manifest.permissions, [
    'alarms',
    'storage',
    'tabs',
    'webNavigation',
    'webRequest',
    'cookies',
    'scripting',
    'clipboardRead',
    'clipboardWrite',
  ]);
});

test('loads a main-world location bridge before the isolated content script', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

  assert.deepEqual(manifest.content_scripts, [
    {
      matches: ['<all_urls>'], js: ['assets/session-relay.js'], run_at: 'document_start',
      all_frames: true, match_origin_as_fallback: true,
    },
    {
      matches: ['<all_urls>'],
      js: ['assets/location-bridge.js'],
      run_at: 'document_start',
      all_frames: true,
      match_origin_as_fallback: true,
      world: 'MAIN',
    },
    {
      matches: ['<all_urls>'],
      js: ['assets/content.js'],
      run_at: 'document_idle',
      all_frames: true,
      match_origin_as_fallback: true,
    },
  ]);
});
