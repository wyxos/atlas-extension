import { areImageWidgetsHidden, findPageExclusion, loadPageExclusions, observePageExclusions } from '../shared/page-exclusions.js';
import { locationBridgeEventName } from './content-runtime.js';

// Rule storage and navigation stay subscribed so a paused document can resume
// without a refresh. Everything that acts on the page lives in the active scope.
export function bindPageExclusionLifecycle({
  start,
  setImageWidgetsHidden = () => {},
  windowContext = window,
  load = loadPageExclusions,
  observe = observePageExclusions,
} = {}) {
  let rules = null;
  let stop = null;
  let disposed = false;

  function reconcile() {
    if (disposed || rules === null) return;
    const url = windowContext.location.href;
    if (findPageExclusion(rules, url)) {
      const previous = stop;
      stop = null;
      previous?.();
    } else {
      setImageWidgetsHidden(areImageWidgetsHidden(rules, url));
      if (stop === null) stop = start();
    }
  }

  function applyRules(nextRules) {
    rules = nextRules;
    reconcile();
  }

  const lifecycle = new globalThis.AbortController();
  for (const type of [locationBridgeEventName, 'popstate', 'hashchange', 'pageshow']) {
    windowContext.addEventListener(type, reconcile, { passive: true, signal: lifecycle.signal });
  }
  windowContext.navigation?.addEventListener('currententrychange', reconcile, { signal: lifecycle.signal });
  const unsubscribe = observe(applyRules);
  void load().then((stored) => {
    if (rules === null) applyRules(stored);
  }).catch(() => { /* Keep the page inactive while the exclusions are unavailable. */ });

  return () => {
    disposed = true;
    lifecycle.abort();
    unsubscribe?.();
    stop?.();
    stop = null;
  };
}
