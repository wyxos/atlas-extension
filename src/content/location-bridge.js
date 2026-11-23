import { installRequestSessionObserver } from './request-session-observer.js';
import { createVideoNetworkSourceObserver } from './video-network-source.js';
import { pageActivityEvent, pageActivityRequestEvent } from './page-activity-events.js';

(() => {
  const eventName = 'atlas-extension-location-change';
  const installKey = '__atlasExtensionLocationBridgeInstalled';

  if (window[installKey] !== true) {
    Object.defineProperty(window, installKey, {
      configurable: false,
      value: true,
    });

    const dispatchLocationChange = () => {
      window.dispatchEvent(new window.Event(eventName));
    };
    const bindHistoryMethod = (method) => {
      const original = window.history?.[method];

      if (typeof original !== 'function') {
        return;
      }

      window.history[method] = function atlasExtensionHistoryMethod(...args) {
        const result = original.apply(this, args);

        dispatchLocationChange();

        return result;
      };
    };

    if (window.navigation?.currentEntry) {
      window.navigation.addEventListener('currententrychange', dispatchLocationChange);
    } else {
      bindHistoryMethod('pushState');
      bindHistoryMethod('replaceState');
      window.addEventListener('popstate', dispatchLocationChange);
      window.addEventListener('hashchange', dispatchLocationChange);
    }

    let stop = null;
    window.addEventListener(pageActivityEvent, ({ detail }) => {
      if (detail === true && !stop) {
        const stopSession = installRequestSessionObserver(window);
        const stopMedia = createVideoNetworkSourceObserver(window);
        stop = () => { stopMedia(); stopSession(); };
      }
      if (detail === false && stop) {
        stop();
        stop = null;
      }
    });
    window.dispatchEvent(new window.Event(pageActivityRequestEvent));
  }
})();
