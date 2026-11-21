import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const source = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/content/AssetBadge.vue'),
  'utf8',
);

test('asset badge uses icon metadata instead of Atlas fallback or type text', () => {
  assert.doesNotMatch(source, />Atlas</);
  assert.doesNotMatch(source, /badge\.summary/);
  assert.match(source, /badge\.resolutionLabel/);
  assert.match(source, /ImageIcon/);
  assert.match(source, /Video/);
  assert.match(source, /Volume2/);
});

test('widget options owns the batch checkbox and feedback when available', () => {
  const settings = fs.readFileSync(path.resolve(import.meta.dirname, '../src/content/WidgetSettingsDialog.vue'), 'utf8');
  assert.doesNotMatch(source, /badge\.batch|batch-toggle/);
  assert.match(settings, /badge\?\.batch\?\.available/);
  assert.match(settings, /type="checkbox"/);
  assert.match(settings, /batch-toggle/);
  assert.match(settings, /badge\.batch\.saving/);
  assert.match(settings, /badge\.batch\.supported === false/);
  assert.match(settings, /badge\.batch\.error/);
  assert.match(settings, /badge\.batch\.unsupportedMessage/);
});

test('asset badge exposes settings and keeps the close tab controls in its page dialog', () => {
  const settings = fs.readFileSync(path.resolve(import.meta.dirname, '../src/content/WidgetSettingsDialog.vue'), 'utf8');
  assert.match(source, /aria-haspopup="dialog"/);
  assert.doesNotMatch(source, /close-mode-change|After download queues|After download completes/);
  assert.match(settings, /ExtensionDialog/);
  assert.match(settings, /aria-controls="atlas-widget-close-tab-options"/);
  assert.match(settings, /Close tab/);
  assert.match(settings, /type="radio"/);
  assert.match(settings, /After download queues/);
  assert.match(settings, /After download completes/);
  assert.match(settings, /Reset position/);
});

test('asset badge renders actionable failure copy without a failed zero-percent state', () => {
  assert.match(source, /badge\.failureMessage/);
  assert.doesNotMatch(source, /FAILED.*0%/i);
});

test('asset badge listens for local shortcut reactions on non-control surfaces', () => {
  assert.match(source, /reactionFromBadgeShortcutEvent/);
  assert.match(source, /handleBadgeShortcut/);
  assert.match(source, /@click="handleBadgeShortcut"/);
  assert.match(source, /@mousedown="handleBadgeShortcut"/);
  assert.match(source, /@contextmenu="handleBadgeShortcut"/);
});

test('the settings panel owns downloaded file actions and preserves background opening', () => {
  const settings = fs.readFileSync(path.resolve(import.meta.dirname, '../src/content/WidgetSettingsDialog.vue'), 'utf8');
  assert.doesNotMatch(source, /canOpenFile|canDeleteFile|open-file/);
  assert.match(settings, /badge\?\.canOpenFile/);
  assert.match(settings, /badge\?\.canDeleteFile/);
  assert.match(settings, /emit\('open-file'\)/);
  assert.match(settings, /@auxclick\.middle\.stop\.prevent="emit\('open-file', false\)"/);
  assert.doesNotMatch(settings, /atlasFileUrl|atlas_url/);
});
