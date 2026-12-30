export function getAssetSheetStyles() {
  return `
    .atlas-asset-sheet-trigger {
      align-items: center;
      appearance: none;
      backdrop-filter: blur(8px);
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 4px;
      bottom: 16px;
      box-shadow: 0 14px 32px rgba(0, 0, 0, 0.38);
      box-sizing: border-box;
      color: var(--foreground);
      cursor: pointer;
      display: flex;
      font: 700 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      gap: 7px;
      min-height: 42px;
      padding: 0 8px 0 14px;
      pointer-events: auto;
      position: fixed;
      right: 16px;
      transition: background 160ms ease, box-shadow 160ms ease, transform 160ms ease;
      z-index: 2147483644;
    }

    .atlas-asset-sheet-trigger:hover,
    .atlas-asset-sheet-trigger:focus-visible {
      background: var(--muted-hover);
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.44);
      outline: 2px solid var(--ring);
      outline-offset: 2px;
      transform: translateY(-1px);
    }

    .atlas-asset-sheet-count {
      align-items: center;
      background: var(--primary);
      color: var(--primary-foreground);
      border-radius: 3px;
      display: inline-flex;
      height: 26px;
      justify-content: center;
      min-width: 26px;
      padding: 0 6px;
    }

    .atlas-asset-sheet-overlay {
      align-items: stretch;
      background: color-mix(in srgb, var(--background) 75%, transparent);
      display: flex;
      inset: 0;
      justify-content: flex-end;
      pointer-events: auto;
      position: fixed;
      z-index: 2147483646;
    }

    .atlas-asset-sheet {
      background: var(--background);
      border-left: 1px solid var(--border);
      box-shadow: -20px 0 50px rgba(0, 0, 0, 0.4);
      box-sizing: border-box;
      color: var(--foreground);
      container: atlas-asset-sheet / inline-size;
      display: flex;
      flex-direction: column;
      font: 500 14px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      height: 100%;
      max-width: 100%;
      pointer-events: auto;
      width: max(50%, min(100%, 640px));
    }

    .atlas-asset-sheet-header {
      align-items: center;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex: 0 0 auto;
      justify-content: space-between;
      padding: 12px 16px;
    }

    .atlas-asset-sheet-header h2 {
      align-items: center;
      color: var(--foreground);
      display: flex;
      font-size: 17px;
      font-weight: 750;
      gap: 8px;
      line-height: 1.25;
      margin: 0;
    }

    .atlas-asset-sheet-total {
      background: var(--muted);
      border-radius: 3px;
      color: var(--muted-foreground);
      font-size: 12px;
      padding: 1px 7px;
    }

    .atlas-asset-sheet-close {
      align-items: center;
      appearance: none;
      background: var(--muted);
      border: 0;
      border-radius: 3px;
      color: var(--foreground);
      cursor: pointer;
      display: inline-flex;
      flex: 0 0 auto;
      height: 36px;
      justify-content: center;
      width: 36px;
    }

    .atlas-asset-sheet-close:hover,
    .atlas-asset-sheet-close:focus-visible {
      background: var(--muted-hover);
      outline: 2px solid var(--ring);
      outline-offset: 2px;
    }

    .atlas-asset-sheet-body {
      display: flex;
      flex: 1 1 0;
      flex-direction: column;
      min-height: 0;
    }

    .atlas-asset-sheet-list {
      border-bottom: 1px solid var(--border);
      box-sizing: border-box;
      color-scheme: dark;
      display: flex;
      flex: 0 0 auto;
      flex-direction: column;
      gap: 8px;
      max-height: 38%;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 12px;
    }

    .atlas-asset-sheet-item {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 4px;
      box-sizing: border-box;
      display: grid;
      flex: 0 0 auto;
      gap: 12px;
      grid-template-areas: "preview meta reactions";
      grid-template-columns: 64px minmax(0, 1fr) auto;
      padding: 8px;
      position: relative;
    }

    .atlas-asset-sheet-item-selected {
      border-color: var(--primary);
      box-shadow: inset 0 0 0 1px var(--primary);
    }

    .atlas-asset-sheet-item-meta {
      appearance: none;
      background: transparent;
      border: 0;
      color: inherit;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      font: inherit;
      gap: 4px;
      grid-area: meta;
      justify-content: center;
      min-width: 0;
      padding: 0;
      text-align: left;
    }

    /* The whole card selects its asset; the reactions stay above it. */
    .atlas-asset-sheet-item-meta::after { border-radius: 4px; content: ""; inset: 0; position: absolute; }
    .atlas-asset-sheet-item-meta:focus-visible { outline: none; }
    .atlas-asset-sheet-item-meta:focus-visible::after { outline: 2px solid var(--ring); outline-offset: 1px; }

    .atlas-asset-sheet-failure { color: var(--content-unsafe); font-size: 12px; overflow-wrap: anywhere; }

    .atlas-asset-sheet-preview {
      align-items: center;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 3px;
      display: flex;
      grid-area: preview;
      height: 64px;
      justify-content: center;
      overflow: hidden;
      position: relative;
      width: 64px;
    }

    .atlas-asset-sheet-preview-media {
      height: 100%;
      object-fit: cover;
      opacity: 0;
      transition: opacity 160ms ease;
      width: 100%;
    }

    .atlas-asset-sheet-preview-media-ready {
      opacity: 1;
    }

    .atlas-asset-sheet-preview-loader {
      color: var(--muted-foreground);
      position: absolute;
    }

    .atlas-asset-sheet-preview-fallback {
      color: var(--muted-foreground);
    }

    .atlas-asset-sheet-kind {
      align-items: center;
      color: var(--foreground);
      display: flex;
      font-size: 13px;
      font-weight: 700;
      gap: 6px;
    }

    .atlas-asset-sheet-kind span {
      color: var(--muted-foreground);
      font-size: 11px;
      font-weight: 600;
    }

    .atlas-asset-sheet-source {
      color: var(--muted-foreground);
      font-size: 12px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .atlas-asset-sheet-reactions {
      align-items: center;
      display: flex;
      gap: 2px;
      grid-area: reactions;
      position: relative;
      z-index: 1;
    }

    .atlas-asset-sheet-reaction {
      align-items: center;
      appearance: none;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 3px;
      color: var(--foreground);
      cursor: pointer;
      display: inline-flex;
      height: 36px;
      justify-content: center;
      padding: 0;
      width: 36px;
    }

    .atlas-asset-sheet-reaction:disabled {
      cursor: wait;
      opacity: 0.55;
    }

    .atlas-asset-sheet-fade-enter-active,
    .atlas-asset-sheet-fade-leave-active {
      transition: opacity 180ms ease;
    }

    .atlas-asset-sheet-fade-enter-active .atlas-asset-sheet,
    .atlas-asset-sheet-fade-leave-active .atlas-asset-sheet {
      transition: transform 180ms ease;
    }

    .atlas-asset-sheet-fade-enter-from,
    .atlas-asset-sheet-fade-leave-to {
      opacity: 0;
    }

    .atlas-asset-sheet-fade-enter-from .atlas-asset-sheet,
    .atlas-asset-sheet-fade-leave-to .atlas-asset-sheet {
      transform: translateX(100%);
    }

    @media (max-width: 520px) {
      .atlas-asset-sheet-trigger {
        bottom: 12px;
        right: 12px;
      }
    }

    @container atlas-asset-sheet (min-width: 900px) {
      .atlas-asset-sheet-body-many { flex-direction: row; }

      .atlas-asset-sheet-body-many .atlas-asset-sheet-list {
        border-bottom: 0;
        border-right: 1px solid var(--border);
        max-height: none;
        width: 380px;
      }

      .atlas-asset-sheet-body-many .atlas-asset-sheet-item {
        gap: 4px 12px;
        grid-template-areas: "preview meta" "preview reactions";
        grid-template-columns: 64px minmax(0, 1fr);
      }

      .atlas-asset-sheet-body-many .atlas-asset-sheet-preview { align-self: center; }
      .atlas-asset-sheet-body-many .atlas-asset-sheet-reactions { margin-left: -9px; }
    }

    @container atlas-asset-sheet (max-width: 480px) {
      .atlas-asset-sheet-list { max-height: 44%; }

      .atlas-asset-sheet-item {
        gap: 4px 12px;
        grid-template-areas: "preview meta" "reactions reactions";
        grid-template-columns: 64px minmax(0, 1fr);
      }

      .atlas-asset-sheet-reactions { justify-content: space-around; }
      .atlas-asset-sheet-reaction { height: 44px; width: 44px; }
    }

    @media (prefers-reduced-motion: reduce) {
      .atlas-asset-sheet-trigger,
      .atlas-asset-sheet-fade-enter-active,
      .atlas-asset-sheet-fade-leave-active,
      .atlas-asset-sheet-fade-enter-active .atlas-asset-sheet,
      .atlas-asset-sheet-fade-leave-active .atlas-asset-sheet,
      .atlas-asset-sheet-preview-media {
        transition-duration: 1ms;
      }
    }
  `;
}
