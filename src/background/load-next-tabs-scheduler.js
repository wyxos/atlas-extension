import {
  loadNextTabsBatchStorageKey,
  normalizeLoadNextTabsDelaySeconds,
} from '../shared/load-next-tabs-messages.js';
import { reloadNextTab, selectNextTabIds } from './load-next-tabs.js';
import { defaultReloadDelayMs } from './tab-reload-pacing.js';

const alarmPrefix = 'atlas-load-next-tabs:';
const workerIdleMs = 30_000;

export function createLoadNextTabsScheduler({
  alarms = globalThis.chrome?.alarms,
  runtime = globalThis.chrome?.runtime,
  storage = globalThis.chrome?.storage?.session,
  tabAllowed = () => true,
  tabsApi = globalThis.chrome?.tabs,
  waitForPageRules = () => {},
  onError = console.error,
} = {}) {
  const timers = new Map();
  let tail = Promise.resolve();

  function enqueue(operation) {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  }

  async function read(windowId) {
    const key = loadNextTabsBatchStorageKey(windowId);
    return (await storage.get(key))[key];
  }

  function save(batch) {
    return storage.set({ [loadNextTabsBatchStorageKey(batch.windowId)]: batch });
  }

  function clearTimer(windowId) {
    globalThis.clearTimeout(timers.get(windowId));
    timers.delete(windowId);
  }

  async function schedule(batch) {
    const { windowId, nextAt } = batch;
    clearTimer(windowId);
    // The alarm wakes a suspended worker. A one-shot timer keeps short delays
    // precise because Chrome can round up alarms, even when set with `when`.
    // Neither mechanism checks page readiness or polls for changes.
    await alarms.create(alarmPrefix + windowId, { when: Math.max(nextAt, Date.now() + 1000) });
    await save(batch);
    const remaining = Math.max(0, nextAt - Date.now());
    if (remaining < workerIdleMs) {
      const timer = globalThis.setTimeout(() => {
        timers.delete(windowId);
        void wake(windowId).catch(onError);
      }, remaining);
      timers.set(windowId, timer);
    }
  }

  async function finish(batch) {
    clearTimer(batch.windowId);
    await save(batch);
    await alarms.clear(alarmPrefix + batch.windowId);
  }

  async function reloadOne(batch) {
    const { windowId, tabIds, reloaded, failed, delayMs, inFlight } = batch;
    const index = reloaded + failed;
    // If the worker was interrupted during an attempt, its outcome is unknown.
    // Continue without reloading the same tab a second time.
    let succeeded = false;
    if (!inFlight) {
      // Leave a wakeup for an interrupted reload before recording the attempt.
      await alarms.create(alarmPrefix + windowId, { when: Date.now() + 60_000 });
      await save({ ...batch, inFlight: true });
      await waitForPageRules();
      succeeded = await reloadNextTab({
        runtime, tabAllowed, tabId: tabIds[index], tabsApi, delayMs: Math.min(delayMs, defaultReloadDelayMs),
      });
    }
    const updated = {
      ...batch,
      reloaded: reloaded + Number(succeeded),
      failed: failed + Number(!succeeded),
      inFlight: false,
      nextAt: Date.now() + delayMs,
    };
    if (index + 1 === tabIds.length) {
      await finish({ ...updated, phase: 'completed', tabIds: [] });
    } else {
      await schedule(updated);
    }
  }

  function wake(windowId) {
    return enqueue(async () => {
      const batch = await read(windowId);
      if (batch?.phase !== 'running') return;
      try {
        if (batch.nextAt > Date.now()) {
          await schedule(batch);
          return;
        }
        clearTimer(windowId);
        await reloadOne(batch);
      } catch (error) {
        const current = await read(windowId);
        if (current?.phase === 'running') {
          await finish({ ...current, phase: 'stopped', tabIds: [], error: 'The remaining tabs could not be scheduled.' });
        }
        throw error;
      }
    });
  }

  return {
    start({ activeTabId, delaySeconds, limit, windowId }) {
      return enqueue(async () => {
        if (!Number.isInteger(windowId) || windowId < 0) throw new Error('No browser window is available.');
        if ((await read(windowId))?.phase === 'running') throw new Error('Tabs are already loading in this window.');
        await waitForPageRules();
        const tabIds = await selectNextTabIds({ activeTabId, limit, runtime, tabAllowed, tabsApi, windowId });
        const batch = {
          phase: tabIds.length === 0 ? 'completed' : 'running',
          windowId,
          tabIds,
          total: tabIds.length,
          reloaded: 0,
          failed: 0,
          delayMs: Math.round(normalizeLoadNextTabsDelaySeconds(delaySeconds) * 1000),
          nextAt: Date.now(),
        };
        if (tabIds.length === 0) await save(batch);
        else await schedule(batch);
        return { accepted: true };
      });
    },
    stop(windowId) {
      return enqueue(async () => {
        if (!Number.isInteger(windowId) || windowId < 0) throw new Error('No browser window is available.');
        const batch = await read(windowId);
        if (batch?.phase === 'running') await finish({ ...batch, phase: 'stopped', tabIds: [] });
        return { accepted: true };
      });
    },
    handleAlarm(name) {
      if (name.startsWith(alarmPrefix)) return wake(Number(name.slice(alarmPrefix.length)));
      return Promise.resolve();
    },
    recover(windowIds) {
      return enqueue(async () => {
        if (windowIds.length === 0) return;
        const keys = windowIds.map(loadNextTabsBatchStorageKey);
        const batches = Object.values(await storage.get(keys)).filter((batch) => batch?.phase === 'running');
        if (batches.length === 0) return;
        // A worker can stop while handling an alarm that Chrome already consumed.
        const scheduled = new Set((await alarms.getAll()).map(({ name }) => name));
        for (const batch of batches) {
          if (!scheduled.has(alarmPrefix + batch.windowId)) await schedule(batch);
        }
      });
    },
    removeWindow(windowId) {
      return enqueue(async () => {
        if (!await read(windowId)) return;
        clearTimer(windowId);
        await storage.remove(loadNextTabsBatchStorageKey(windowId));
        await alarms.clear(alarmPrefix + windowId);
      });
    },
  };
}
