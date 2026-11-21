export function getCollectionProgressStyles() {
  return `
    .atlas-collection-progress {
      background: var(--card);
      border-radius: 4px;
      bottom: max(70px, env(safe-area-inset-bottom, 0px));
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38);
      box-sizing: border-box;
      color: var(--card-foreground);
      font: 500 13px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      max-height: calc(100vh - 82px);
      max-height: calc(100dvh - 82px);
      overflow: auto;
      overflow-wrap: anywhere;
      padding: 14px;
      pointer-events: auto;
      position: fixed;
      right: 16px;
      width: min(340px, calc(100% - 32px));
      z-index: 2147483647;
    }
    .atlas-collection-progress[hidden], .atlas-collection-action[hidden] { display: none; }
    .atlas-collection-heading { color: inherit; font-size: 14px; font-weight: 700; line-height: 1.35; margin: 0; }
    .atlas-collection-counts { font-variant-numeric: tabular-nums; margin: 5px 0 0; }
    .atlas-collection-bar { background: var(--border); border-radius: 2px; height: 6px; margin-top: 12px; overflow: hidden; }
    .atlas-collection-bar-fill { background: var(--primary); height: 100%; }
    .atlas-collection-bar[data-indeterminate] .atlas-collection-bar-fill { background: var(--muted-foreground); }
    .atlas-collection-progress[data-phase="paused"] .atlas-collection-bar-fill,
    .atlas-collection-progress[data-phase="cancelled"] .atlas-collection-bar-fill { background: var(--content-warning); }
    .atlas-collection-progress[data-phase="completed"] .atlas-collection-bar-fill { background: var(--content-safe); }
    .atlas-collection-note { color: var(--muted-foreground); font-size: 12px; margin: 8px 0 0; }
    .atlas-collection-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; margin-top: 12px; }
    .atlas-collection-action {
      appearance: none;
      background: var(--background);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      color: inherit;
      cursor: pointer;
      font: 600 12px/1.35 system-ui, sans-serif;
      min-height: 34px;
      padding: 6px 12px;
    }
    .atlas-collection-action:hover:not(:disabled) { background: var(--muted-hover); }
    .atlas-collection-action:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .atlas-collection-action:disabled { cursor: wait; opacity: 0.6; }
    .atlas-collection-action-primary { background: var(--primary); border-color: transparent; color: var(--primary-foreground); }
    .atlas-collection-action-primary:hover:not(:disabled) { background: var(--primary-hover); }
    .atlas-collection-progress::selection, .atlas-collection-progress ::selection { background: var(--primary); color: var(--primary-foreground); }
    @media (max-width: 520px) {
      .atlas-collection-progress { right: 12px; width: calc(100% - 24px); }
      .atlas-collection-action { min-height: 40px; }
    }
  `;
}
