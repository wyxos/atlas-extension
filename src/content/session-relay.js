import { installRequestSessionRelay } from './request-session-observer.js';
import { pageActivityEvent, pageActivityRequestEvent } from './page-activity-events.js';
import { findPageExclusion, loadPageExclusions, observePageExclusions } from '../shared/page-exclusions.js';

let rules;
const isAllowed = () => rules !== undefined && !findPageExclusion(rules, window.location.href);
const sync = () => window.dispatchEvent(new window.CustomEvent(pageActivityEvent, { detail: isAllowed() }));

function applyRules(next) {
  rules = next;
  sync();
}

installRequestSessionRelay(window, globalThis.chrome, isAllowed);
window.addEventListener(pageActivityRequestEvent, sync);
window.addEventListener('atlas-extension-location-change', sync);
window.navigation?.addEventListener('currententrychange', sync);
window.addEventListener('pageshow', sync);
observePageExclusions(applyRules);
void loadPageExclusions().then(initial => {
  if (rules === undefined) applyRules(initial);
}).catch(() => {});
