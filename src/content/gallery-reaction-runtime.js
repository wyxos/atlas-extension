import { acknowledgeGallerySegmentViaBackground } from './background-api.js';
import { createGalleryOperationLock } from './gallery-operation-lock.js';
import { createGalleryReactionOperation } from './gallery-reaction-operation.js';
import { reactionFailureFromError, safePostReactionError } from './reaction-failure-state.js';

// The page has one navigation owner, including request inspection. A paused
// operation retains its pending segment until Retry or explicit Close.
export function createGalleryReactionRuntime({ getOverlay, updateBadgeState, applyAccepted, closeAfterReaction, signal }, dependencies = {}) {
  const lock = createGalleryOperationLock();
  const createOperation = dependencies.createOperation ?? createGalleryReactionOperation;
  const waiting = [];
  let active = null;
  let preview = null;
  let dismissing = false;
  let currentAction = null;
  const canAutoClose = () => waiting.length === 0;
  signal?.addEventListener('abort', () => {
    active?.operation.cancel();
    preview?.operation.cancel();
    for (const action of waiting.splice(0)) action.resolve();
  }, { once: true });

  function showProgress(state) {
    getOverlay().showCollectionProgress({ ...state, waitingReactions: waiting.length });
  }

  function drain() {
    if (signal?.aborted || lock.busy || dismissing || waiting.length === 0) return;
    if (active) {
      if (active.operation.state.phase === 'completed' && !active.dismissFailed) void dismiss();
      return;
    }
    const action = waiting.shift();
    currentAction = action;
    void lock.runAction(async () => {
      if (!signal?.aborted) await action.callback(action.delayed);
    }).catch(error => {
      if (!signal?.aborted) getOverlay().showError(reactionFailureFromError(error).message);
    }).finally(() => {
      currentAction = null;
      action.resolve();
      drain();
    });
  }

  async function run(collection) {
    if (signal?.aborted) return;
    const overlay = getOverlay();
    if (collection.notice) overlay.clearError(collection.notice);
    collection.notice = null;
    updateBadgeState(collection.id, { isBusy: true, submittingReaction: collection.reactionType });
    try {
      const payload = await collection.operation.run({
        onProgress: (state) => { if (!signal?.aborted) showProgress(state); },
        onAccepted: (accepted) => { if (!signal?.aborted) applyAccepted(accepted); },
      });
      if (signal?.aborted) return;
      try {
        const result = canAutoClose() && await closeAfterReaction(payload, collection.reactionType, signal, canAutoClose, collection.flipCloseTab);
        if (result?.closeResult?.error) overlay.showError('The gallery was queued, but Chrome could not close the tab.');
      } catch (error) { overlay.showError(safePostReactionError(error)); }
    } catch (error) {
      if (!signal?.aborted && error?.code !== 'BATCH_CANCELLED') {
        collection.notice = `Gallery collection paused · ${reactionFailureFromError(error).message}`;
        overlay.showError(collection.notice);
      }
    } finally {
      if (!signal?.aborted) updateBadgeState(collection.id, { isBusy: false, submittingReaction: null });
    }
  }
  async function dismiss() {
    const collection = active;
    if (!collection || dismissing || collection.operation.running) return;
    dismissing = true;
    try {
      await collection.operation.dismiss();
      if (active === collection) active = null;
      if (!signal?.aborted) {
        const overlay = getOverlay();
        if (collection.notice) overlay.clearError(collection.notice);
        if (waiting.length > 0) overlay.clearCollectionProgress();
      }
    } catch {
      collection.dismissFailed = true;
      if (signal?.aborted) return;
      showProgress(collection.operation.state);
      collection.notice = 'Could not close the collection. Try closing it again.';
      getOverlay().showError(collection.notice);
    } finally {
      dismissing = false;
      drain();
    }
  }
  // Collecting moves the page through the gallery, so a repeated shortcut lands
  // on a different item and would queue a second reaction to the same gallery.
  function reactsToRunningGallery(element) {
    if (!element || lock.kind !== 'action') return false;
    const gallery = currentAction ? currentAction.gallery : active?.gallery;
    return gallery?.contains(element) === true;
  }
  return {
    react(callback, key, { element = null, gallery = null } = {}) {
      if (signal?.aborted || reactsToRunningGallery(element)) return Promise.resolve();
      const last = waiting.at(-1) ?? currentAction;
      if (key !== undefined && last?.key === key) return last.promise;
      let resolve;
      const promise = new Promise(complete => { resolve = complete; });
      const delayed = lock.busy || dismissing || active !== null || waiting.length > 0;
      waiting.push({ callback, delayed, gallery, key, promise, resolve });
      if (active && (active.operation.state.phase !== 'completed' || active.dismissFailed)) showProgress(active.operation.state);
      drain();
      return promise;
    },
    canAutoClose,
    inspect(key, callback, id) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (dismissing || (active && active.operation.state.phase !== 'completed')) {
        return Promise.reject(Object.assign(new Error('Retry or close the current gallery collection before inspecting a request.'), { code: 'BATCH_COLLECTION_BUSY' }));
      }
      const inspection = lock.runPreview(key, async () => {
        try {
          signal?.throwIfAborted();
          return await callback(operation => {
            signal?.throwIfAborted();
            preview = { operation, id };
          });
        }
        finally { preview = null; }
      });
      void inspection.then(drain, drain);
      return inspection;
    },
    start(request) {
      if (signal?.aborted) return;
      active = { id: request.id, reactionType: request.event.type, flipCloseTab: request.event.flipCloseTab === true,
        gallery: currentAction?.gallery ?? null,
        operation: createOperation(request, { acknowledge: acknowledgeGallerySegmentViaBackground }) };
      return run(active);
    },
    cancel() { active?.operation.cancel(); },
    cancelInspection({ id } = {}) { if (preview && preview.id === id) preview.operation.cancel(); },
    retry() {
      if (!active || lock.busy || dismissing) return;
      active.dismissFailed = false;
      return lock.runAction(() => run(active)).finally(drain);
    },
    dismiss,
  };
}
