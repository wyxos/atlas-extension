const reloadQueues = new WeakMap();
export const defaultReloadDelayMs = 2000;

// Reload callbacks acknowledge the request, not page readiness. A one-shot
// cooldown limits browser load; page events cannot guarantee this spacing.
const delay = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

export function paceTabReload({ tabsApi, wait = delay, delayMs = defaultReloadDelayMs }, reload) {
  let queue = reloadQueues.get(tabsApi);
  if (!queue) {
    queue = { tail: Promise.resolve(), completedAt: null };
    reloadQueues.set(tabsApi, queue);
  }
  const pending = queue.tail.then(async () => {
    if (queue.completedAt !== null) {
      const remaining = delayMs - (Date.now() - queue.completedAt);
      if (remaining > 0) await wait(remaining);
    }
    try {
      return await reload();
    } finally {
      queue.completedAt = Date.now();
    }
  });
  // Failed reloads still release the shared queue and retain their cooldown.
  queue.tail = pending.catch(() => {});
  return pending;
}
