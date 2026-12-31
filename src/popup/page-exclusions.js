import {
  findPageExclusion,
  getExclusionDomain,
  getHiddenWidgetTypes,
  loadPageExclusions,
  normalizeExclusionUrl,
  observePageExclusions,
  setPageExclusions,
  widgetExclusionScopes,
} from '../shared/page-exclusions.js';
import { queryActiveTab } from './scan-active-tab.js';

export function initializePageExclusions({ onScanAvailabilityChange }) {
  const urlButton = document.querySelector('#atlas-popup-exclude-url');
  const domainButton = document.querySelector('#atlas-popup-exclude-domain');
  const includeButton = document.querySelector('#atlas-popup-include-page');
  const widgetControls = document.querySelector('#atlas-popup-widget-controls');
  const disableControls = document.querySelector('#atlas-popup-disable-controls');
  // All covers every widget type together, so its state always follows theirs.
  const widgetTypes = Object.keys(widgetExclusionScopes);
  const widgetToggles = [...widgetTypes.map(type => [type, [type]]), ['all', widgetTypes]]
    .map(([name, types]) => ({
      types,
      button: document.querySelector(`#atlas-popup-toggle-${name}-widgets`),
    }));
  const widgetButtons = widgetToggles.map(({ button }) => button);
  const domainTarget = document.querySelector('#atlas-popup-exclude-domain-target');
  const status = document.querySelector('#atlas-popup-page-status');
  let url = null;
  let domain = null;
  let exclusions = [];
  let revision = 0;
  let ready = false;
  let pending = false;
  let error = '';

  const areWidgetsShown = types => {
    const hidden = getHiddenWidgetTypes(exclusions, url);
    return !types.some(type => hidden.includes(type));
  };

  const rendered = () => {
    const rule = findPageExclusion(exclusions, url);
    widgetControls.hidden = disableControls.hidden = !ready || !url || Boolean(rule);
    includeButton.hidden = !ready || !rule;
    for (const { types, button } of widgetToggles) button.setAttribute('aria-pressed', String(areWidgetsShown(types)));
    for (const button of [urlButton, domainButton, includeButton, ...widgetButtons]) button.disabled = pending;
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
    urlButton.title = url ?? '';
    domainButton.title = domainTarget.textContent = domain ?? '';
    if (initialRevision === revision) exclusions = saved;
    ready = true;
    rendered();
  }).catch(() => {
    error = 'Could not read page controls. Reopen the popup to try again.';
    rendered();
  });

  urlButton.addEventListener('click', () => void changeRules([{ scope: 'url', value: url }], true, urlButton));
  domainButton.addEventListener('click', () => void changeRules([{ scope: 'domain', value: domain }], true, domainButton));
  includeButton.addEventListener('click', () => void changeRules([findPageExclusion(exclusions, url)], false, includeButton));
  for (const { types, button } of widgetToggles) {
    button.addEventListener('click', () => void changeRules(
      types.map(type => ({ scope: widgetExclusionScopes[type], value: url })), areWidgetsShown(types), button,
    ));
  }

  async function changeRules(rules, excluded, button) {
    if (pending || !rules.every(rule => rule?.value)) return;
    const hadFocus = document.activeElement === button;
    const startingRevision = revision;
    const previousBlockingRule = findPageExclusion(exclusions, url);
    error = '';
    pending = true;
    rendered();
    try {
      const saved = await setPageExclusions(rules, excluded);
      if (startingRevision === revision) exclusions = saved;
    } catch {
      error = 'Could not save the change. Try again.';
    } finally {
      pending = false;
      rendered();
      if (hadFocus && (document.activeElement === document.body || document.activeElement === button)) {
        const blockingRule = findPageExclusion(exclusions, url);
        const nextButton = blockingRule ? includeButton : (previousBlockingRule?.scope === 'domain' ? domainButton : urlButton);
        ((error || widgetButtons.includes(button)) && !button.closest('[hidden]') ? button : nextButton).focus();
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
