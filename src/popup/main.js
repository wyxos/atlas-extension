import { h, render } from 'vue';
import {
  Activity,
  ClipboardCopy,
  ClipboardPaste,
  CodeXml,
  Globe,
  Image,
  Images,
  Link2Off,
  Minus,
  Plus,
  RefreshCw,
  Rows3,
  ScanSearch,
  Settings,
  ShieldCheck,
  Video,
  Volume2,
} from '@lucide/vue';
import './style.css';
import { desktopConnectionStorageKey } from '../background/desktop-connection-state.js';
import { requestDesktopDiagnostics } from '../shared/desktop-messages.js';
import { applyAtlasDarkTheme } from '../shared/theme-tokens.js';
import { observeNextTabsBatch, requestNextTabsLoad, requestNextTabsStop } from './load-next-tabs.js';
import { describeDesktopStatus } from './desktop-status.js';
import { openExtensionOptions } from './open-options.js';
import { openServiceWorkerDetails } from './open-service-worker.js';
import { requestExtensionReload } from './reload-extension.js';
import { requestActiveTabScan } from './scan-active-tab.js';
import {
  copyCurrentWindowTabLinksToClipboard,
  openClipboardLinksInCurrentWindow,
} from './tab-links.js';
import { initializeNextTabsLimit } from './load-next-tabs-limit.js';
import { initializeNextTabsDelay } from './load-next-tabs-delay.js';
import { initializePageExclusions } from './page-exclusions.js';
import { sendBackgroundRequest } from '../content/background-api.js';

applyAtlasDarkTheme();
document.querySelector('#atlas-popup-version').textContent = `v${globalThis.chrome.runtime.getManifest().version}`;

const scanButton = document.querySelector('#atlas-popup-scan');
const loadNextTabsButton = document.querySelector('#atlas-popup-load-next-tabs');
const loadNextTabsActionLabel = document.querySelector('#atlas-popup-load-next-tabs-action-label');
const loadNextTabsStatus = document.querySelector('#atlas-popup-load-next-tabs-status');
const loadNextTabsDecrementButton = document.querySelector('#atlas-popup-load-next-tabs-decrement');
const loadNextTabsIncrementButton = document.querySelector('#atlas-popup-load-next-tabs-increment');
const loadNextTabsLimitInput = document.querySelector('#atlas-popup-load-next-tabs-limit');
const loadNextTabsDelayInput = document.querySelector('#atlas-popup-load-next-tabs-delay');
const copyTabLinksButton = document.querySelector('#atlas-popup-copy-tab-links');
const openClipboardLinksButton = document.querySelector('#atlas-popup-open-clipboard-links');
const reloadButton = document.querySelector('#atlas-popup-reload');
const testEventsButton = document.querySelector('#atlas-popup-test-events');
const serviceWorkerButton = document.querySelector('#atlas-popup-service-worker');
const openOptionsButton = document.querySelector('#atlas-popup-open-options');
const actionStatusElement = document.querySelector('#atlas-popup-action-status');
const connectionStatusElement = document.querySelector('#atlas-popup-connection-status');
const pairingStatusElement = document.querySelector('#atlas-popup-pairing-status');
let popupBusy = false;
let nextTabsRequestPending = true;
let nextTabsBatch = null;
let pageScanUnavailable = true;

scanButton?.addEventListener('click', () => {
  void scanActiveTab().catch(() => { setActionStatus('The action failed. Try again.'); setBusy(false); });
});

loadNextTabsButton?.addEventListener('click', () => {
  void changeNextTabsBatch();
});

copyTabLinksButton?.addEventListener('click', () => {
  void copyOpenTabLinks().catch(() => { setActionStatus('The action failed. Try again.'); setBusy(false); });
});

openClipboardLinksButton?.addEventListener('click', () => {
  void openClipboardLinks().catch(() => { setActionStatus('The action failed. Try again.'); setBusy(false); });
});

reloadButton?.addEventListener('click', () => {
  void reloadExtension().catch(() => { setActionStatus('The action failed. Try again.'); setBusy(false); });
});

testEventsButton?.addEventListener('click', () => {
  void testEventPath();
});

openOptionsButton?.addEventListener('click', () => {
  void openOptionsPage().catch(() => { setActionStatus('The action failed. Try again.'); setBusy(false); });
});

serviceWorkerButton?.addEventListener('click', async () => {
  setBusy(true);
  const result = await openServiceWorkerDetails();
  setActionStatus(result.ok ? 'Click service worker under Inspect views. Enable Developer mode if needed.' : result.error);
  setBusy(false);
});

globalThis.chrome?.storage?.onChanged?.addListener?.(handleStorageChange);
globalThis.addEventListener?.('unload', () => {
  globalThis.chrome?.storage?.onChanged?.removeListener?.(handleStorageChange);
});

initializeIcons();
const pageExclusions = initializePageExclusions({
  onScanAvailabilityChange(available) {
    pageScanUnavailable = !available;
    if (scanButton) scanButton.disabled = popupBusy || pageScanUnavailable;
  },
});
globalThis.addEventListener?.('unload', pageExclusions.dispose);
const nextTabsLimit = initializeNextTabsLimit({
  input: loadNextTabsLimitInput,
  decrementButton: loadNextTabsDecrementButton,
  incrementButton: loadNextTabsIncrementButton,
  onError: setNextTabsStatus,
});
const nextTabsDelay = initializeNextTabsDelay({ input: loadNextTabsDelayInput, onError: setNextTabsStatus });
const nextTabsObserver = observeNextTabsBatch({
  onChange(batch) {
    if (batch || nextTabsBatch) setNextTabsStatus(batch ? nextTabsBatchMessage(batch) : '');
    nextTabsBatch = batch;
    renderNextTabsControls();
  },
  onError: setNextTabsStatus,
});
globalThis.addEventListener?.('unload', nextTabsObserver.dispose);
void nextTabsObserver.ready.then(() => {
  nextTabsRequestPending = false;
  renderNextTabsControls();
});
void refreshDesktopStatus();

async function scanActiveTab() {
  setBusy(true);
  setActionStatus('Scanning page...');

  const result = await requestActiveTabScan();

  setActionStatus(result.ok ? 'Scan complete' : result.error);
  setBusy(false);
}

async function changeNextTabsBatch() {
  if (nextTabsRequestPending || popupBusy) return;
  const previous = nextTabsBatch;
  const stopping = previous?.phase === 'running';
  nextTabsRequestPending = true;
  renderNextTabsControls();

  let error;
  try {
    const result = stopping
      ? await requestNextTabsStop({ windowId: previous.windowId })
      : await startNextTabsBatch();
    if (!result.ok) error = result.error;
  } catch {
    error = 'The tab loading action failed. Try again.';
  } finally {
    // A saved transition may reach the popup even if its message reply is lost.
    if (error && (nextTabsBatch === previous || (stopping && nextTabsBatch?.phase === 'running'))) {
      setNextTabsStatus(error);
    }
    nextTabsRequestPending = false;
    renderNextTabsControls();
  }
}

async function startNextTabsBatch() {
  setNextTabsStatus('Starting tab reloads…');
  await Promise.all([nextTabsLimit.ready, nextTabsDelay.ready]);
  return requestNextTabsLoad({ limit: nextTabsLimit.normalize(), delaySeconds: nextTabsDelay.value() });
}

async function copyOpenTabLinks() {
  setBusy(true);
  setActionStatus('Copying open links...');

  const result = await copyCurrentWindowTabLinksToClipboard();

  setActionStatus(result.ok ? copiedLinksMessage(result) : result.error);
  setBusy(false);
}

async function openClipboardLinks() {
  setBusy(true);
  setActionStatus('Opening clipboard links...');

  const result = await openClipboardLinksInCurrentWindow();

  setActionStatus(result.ok ? openedLinksMessage(result) : result.error);
  setBusy(false);
}

async function reloadExtension() {
  setBusy(true);
  setActionStatus('Reloading extension...');

  const result = await requestExtensionReload();

  if (!result.ok) {
    setActionStatus(result.error);
    setBusy(false);
  }
}

async function testEventPath() {
  setBusy(true);
  setActionStatus('Testing Desktop → background → active tab...');

  try {
    const result = await sendRuntimeMessage({ type: 'atlas-extension.desktop.test-event-path' });
    setActionStatus(result?.desktop?.accepted && result?.desktop?.emitted
      && result?.background?.received && result?.content?.acknowledged && result?.content?.applied
      ? 'Event path passed: Desktop emitted, background received, and the active tab applied it'
      : 'Event path was incomplete');
  } catch (error) {
    setActionStatus(error?.message ?? 'Event path test failed');
  } finally {
    setBusy(false);
  }
}

async function openOptionsPage() {
  setBusy(true);
  setActionStatus('Opening options...');

  const result = await openExtensionOptions();

  setActionStatus(result.ok ? 'Options opened' : result.error);
  setBusy(false);
}

async function refreshDesktopStatus() {
  try {
    renderDesktopStatus(describeDesktopStatus(await requestDesktopDiagnostics()));
  } catch {
    renderDesktopStatus(describeDesktopStatus(null));
    setActionStatus('Desktop status is unavailable.');
  }
}

function handleStorageChange(changes, areaName) {
  if (areaName === 'local' && changes?.[desktopConnectionStorageKey]) {
    void refreshDesktopStatus();
  }
}

function renderDesktopStatus(status) {
  if (connectionStatusElement !== null) {
    connectionStatusElement.textContent = status.connectionLabel;
    connectionStatusElement.dataset.state = status.connected ? 'connected' : 'disconnected';
  }

  if (pairingStatusElement !== null) {
    pairingStatusElement.textContent = status.pairingLabel;
    pairingStatusElement.dataset.state = status.pairingLabel === 'Paired'
      ? 'paired'
      : status.pairingLabel === 'Pairing…' ? 'pairing' : 'unpaired';
  }
}

function initializeIcons() {
  const icons = {
    'audio-widgets': Volume2,
    'copy-links': ClipboardCopy,
    decrement: Minus,
    'exclude-domain': Globe,
    'exclude-url': Link2Off,
    'include-page': ShieldCheck,
    'image-widgets': Image,
    increment: Plus,
    'load-tabs': Rows3,
    'media-widgets': Images,
    'open-links': ClipboardPaste,
    options: Settings,
    reload: RefreshCw,
    scan: ScanSearch,
    'test-events': Activity,
    'service-worker': CodeXml,
    'video-widgets': Video,
  };

  for (const element of document.querySelectorAll('[data-atlas-popup-icon]')) {
    const icon = icons[element.dataset.atlasPopupIcon];

    if (icon) {
      render(h(icon, { size: 16, strokeWidth: 2 }), element);
    }
  }
}

function sendRuntimeMessage(message) {
  return sendBackgroundRequest(message);
}

function setBusy(isBusy) {
  popupBusy = isBusy;
  if (scanButton) scanButton.disabled = popupBusy || pageScanUnavailable;
  for (const control of [
    copyTabLinksButton,
    openClipboardLinksButton,
    reloadButton,
    testEventsButton,
    openOptionsButton,
    serviceWorkerButton,
  ]) {
    if (control !== null) {
      control.disabled = isBusy;
    }
  }
  renderNextTabsControls();
}

function renderNextTabsControls() {
  const running = nextTabsBatch?.phase === 'running';
  const disabled = popupBusy || nextTabsRequestPending;
  const label = running ? 'Stop loading tabs' : 'Load next tabs';
  if (loadNextTabsButton) loadNextTabsButton.disabled = disabled;
  if (loadNextTabsActionLabel && loadNextTabsActionLabel.textContent !== label) {
    loadNextTabsActionLabel.textContent = label;
  }
  for (const control of [
    loadNextTabsDecrementButton,
    loadNextTabsIncrementButton,
    loadNextTabsLimitInput,
    loadNextTabsDelayInput,
  ]) {
    if (control) control.disabled = disabled || running;
  }
}

function setActionStatus(message) {
  if (actionStatusElement !== null) {
    actionStatusElement.textContent = message;
  }
}

function setNextTabsStatus(message) {
  if (loadNextTabsStatus && loadNextTabsStatus.textContent !== message) loadNextTabsStatus.textContent = message;
}

function nextTabsBatchMessage({ phase, reloaded, total, failed, error }) {
  const failures = failed > 0 ? `. ${failed} ${failed === 1 ? 'tab' : 'tabs'} failed to reload.` : '';
  const progress = `${reloaded} of ${total} ${total === 1 ? 'tab' : 'tabs'}`;
  if (error) return `${error} Reloaded ${progress}${failures || '.'}`;
  if (phase === 'running') return `Reloaded ${progress}${failures}`;
  if (phase === 'stopped') return `Stopped after reloading ${progress}${failures}`;
  if (total === 0) return 'No tabs to load';
  return `Reloaded ${reloaded} ${reloaded === 1 ? 'tab' : 'tabs'}${failures}`;
}

function copiedLinksMessage(result) {
  const copied = Number(result?.copied) || 0;
  const skipped = Number(result?.skipped) || 0;
  const message = copied === 1 ? 'Copied 1 link' : `Copied ${copied} links`;

  return skipped > 0 ? `${message}; skipped ${skipped}` : message;
}

function openedLinksMessage(result) {
  const opened = Number(result?.opened) || 0;
  const skipped = Number(result?.skipped) || 0;
  const message = opened === 1 ? 'Opened 1 link' : `Opened ${opened} links`;

  return skipped > 0 ? `${message}; skipped ${skipped}` : message;
}
