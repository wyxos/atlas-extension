import {
  loadNextTabsDefaultDelaySeconds,
  loadNextTabsMaxDelaySeconds,
  normalizeLoadNextTabsDelaySeconds,
} from '../shared/load-next-tabs-messages.js';

const delayStorageKey = 'atlasExtensionLoadNextTabsDelaySeconds';

export function initializeNextTabsDelay({ input, onError, storage = globalThis.chrome?.storage?.local }) {
  const value = () => normalizeLoadNextTabsDelaySeconds(input?.valueAsNumber);
  let edited = false;

  async function save(seconds) {
    try {
      await storage.set({ [delayStorageKey]: seconds });
    } catch {
      onError('The tab delay could not be saved.');
    }
  }

  if (input) {
    input.max = String(loadNextTabsMaxDelaySeconds);
    input.value = String(loadNextTabsDefaultDelaySeconds);
    input.addEventListener('input', () => {
      edited = true;
      if (input.value !== '' && input.validity.valid) void save(value());
    });
    input.addEventListener('blur', () => {
      if (input.value === '' || !input.validity.valid) {
        const seconds = value();
        input.value = String(seconds);
        void save(seconds);
      }
    });
  }

  const ready = (async () => {
    try {
      const stored = await storage?.get(delayStorageKey);
      if (input && !edited) input.value = String(normalizeLoadNextTabsDelaySeconds(stored?.[delayStorageKey]));
    } catch {
      onError('The saved tab delay could not be read.');
    }
  })();

  return { ready, value };
}
