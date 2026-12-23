import { initializeAssetSourcePreferences } from './assets.js';
import { createContentInterestReporter } from './content-interest-reporter.js';
import { startContentRuntime } from './content-runtime.js';
import { initializeDropZone } from './drop-zone.js';
import { createGalleryReactionRuntime } from './gallery-reaction-runtime.js';

export function createPageContentSession({
  start, stop, browserActions, statusChecks, scheduleScan, schedulePositionUpdate,
  batchProviderState, closeTabMode, videoDownload, widgetPlacement, interests, gallery, runtime,
}) {
  let preferencesInitialized = false;

  return () => {
    const controller = new globalThis.AbortController();
    const { signal } = controller;
    start(controller, {
      contentInterests: createContentInterestReporter({ ...interests, signal }),
      galleryRuntime: createGalleryReactionRuntime({ ...gallery, signal }),
    });
    window.addEventListener('atlas-browser-provider-changed', () => {
      browserActions.sync(); statusChecks.reset(); scheduleScan();
    }, { signal });
    window.addEventListener('resize', () => browserActions.sync(), { passive: true, signal });
    startContentRuntime({ ...runtime, schedulePositionUpdate, signal });
    if (!preferencesInitialized) {
      preferencesInitialized = true;
      void batchProviderState.initialize();
      void closeTabMode.initialize();
      void videoDownload.initialize();
      void initializeAssetSourcePreferences({ onChanged: () => {
        statusChecks.reset(); scheduleScan(); schedulePositionUpdate();
      } });
    }
    void widgetPlacement.initialize();
    const changes = globalThis.chrome?.storage?.onChanged;
    changes?.addListener?.(widgetPlacement.applyStorageChange);
    signal.addEventListener('abort', () => changes?.removeListener?.(widgetPlacement.applyStorageChange), { once: true });
    initializeDropZone({ signal });
    return () => {
      controller.abort();
      stop();
    };
  };
}
