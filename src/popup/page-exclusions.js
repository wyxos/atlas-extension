import {
  areImageWidgetsHidden,
  findPageExclusion,
  getExclusionDomain,
  imageWidgetExclusionScope,
  loadPageExclusions,
  normalizeExclusionUrl,
  observePageExclusions,
  setPageExclusion,
} from '../shared/page-exclusions.js';
import { queryActiveTab } from './scan-active-tab.js';

export function initializePageExclusions({ onScanAvailabilityChange }) {
  const urlButton = document.querySelector('#atlas-popup-exclude-url');
  const domainButton = document.querySelector('#atlas-popup-exclude-domain');
  const includeButton = document.querySelector('#atlas-popup-include-page');
  const imageButton = document.querySelector('#atlas-popup-toggle-image-widgets');
  const imageLabel = document.querySelector('#atlas-popup-image-widgets-label');
  const urlTarget = document.querySelector('#atlas-popup-exclude-url-target');
  const domainTarget = document.querySelector('#atlas-popup-exclude-domain-target');
  const status = document.querySelector('#atlas-popup-page-status');
  let url = null;
  let domain = null;
  let exclusions = [];
  let revision = 0;
  let ready = false;
  let pending = false;
  let error = '';

  const rendered = () => {
    const rule = findPageExclusion(exclusions, url);
    urlButton.hidden = !ready || !url || Boolean(rule);
    domainButton.hidden = !ready || !domain || Boolean(rule);
    includeButton.hidden = !ready || !rule;
    imageButton.hidden = !ready || !url || Boolean(rule);
    imageLabel.textContent = areImageWidgetsHidden(exclusions, url)
      ? 'Show image widgets on this page'
      : 'Hide image widgets on this page';
    for (const button of [urlButton, domainButton, includeButton, imageButton]) button.disabled = pending;
    onScanAvailabilityChange(ready && Boolean(url) && !rule && !pending);
    status.textContent = error || (pending ? 'Saving…' : pageStatus({ ready, url, rule }));
  };

  const unsubscribe = observePageExclusions((next) => {
    revision += 1;
    exclusions = next;
    rendered();
  });
  rendered();
  const initialRevision = revision;
  void Promise.all([queryActiveTab(), loadPageExclusions()]).then(([tab, saved]) => {
    // The popup captures the committed URL. A navigation pending in the tab
    // does not change the meaning of the actions shown to the user.
    url = normalizeExclusionUrl(tab?.url);
    domain = getExclusionDomain(url);
    urlTarget.textContent = url ?? '';
    domainTarget.textContent = domain ?? '';
    if (initialRevision === revision) exclusions = saved;
    ready = true;
    rendered();
  }).catch(() => {
    error = 'Could not read page controls. Reopen the popup to try again.';
    rendered();
  });

  urlButton.addEventListener('click', () => void changeRule({ scope: 'url', value: url }, true, urlButton));
  domainButton.addEventListener('click', () => void changeRule({ scope: 'domain', value: domain }, true, domainButton));
  includeButton.addEventListener('click', () => void changeRule(findPageExclusion(exclusions, url), false, includeButton));
  imageButton.addEventListener('click', () => void changeRule(
    { scope: imageWidgetExclusionScope, value: url }, !areImageWidgetsHidden(exclusions, url), imageButton,
  ));

  async function changeRule(rule, excluded, button) {
    if (pending || !rule?.value) return;
    const hadFocus = document.activeElement === button;
    const startingRevision = revision;
    const previousBlockingRule = findPageExclusion(exclusions, url);
    error = '';
    pending = true;
    rendered();
    try {
      const saved = await setPageExclusion(rule, excluded);
      if (startingRevision === revision) exclusions = saved;
    } catch {
      error = 'Could not save the change. Try again.';
    } finally {
      pending = false;
      rendered();
      if (hadFocus && (document.activeElement === document.body || document.activeElement === button)) {
        const blockingRule = findPageExclusion(exclusions, url);
        const nextButton = blockingRule ? includeButton : (previousBlockingRule?.scope === 'domain' ? domainButton : urlButton);
        ((error || button === imageButton) && !button.hidden ? button : nextButton).focus();
      }
    }
  }

  return { dispose: unsubscribe };
}

function pageStatus({ ready, url, rule }) {
  if (!ready) return 'Checking this tab…';
  if (!url) return 'Page controls are available for websites.';
  if (!rule) return '';
  const scope = rule.scope === 'domain' ? 'domain' : 'URL';
  return `Atlas is disabled on this ${scope}. ${rule.value}`;
}
