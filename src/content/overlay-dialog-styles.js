export function getOverlayDialogStyles() {
  return `
    dialog[data-atlas-extension-dialog-root] {
      background: transparent;
      border: 0;
      box-sizing: border-box;
      height: 100dvh;
      width: 100vw;
      max-height: none;
      max-width: none;
      margin: 0;
      padding: 0;
      inset: 0;
      position: fixed;
      pointer-events: none;
    }
    dialog[data-atlas-extension-dialog-root]::backdrop { background: transparent; }

    [data-slot="alert-dialog-overlay"] {
      backdrop-filter: blur(3px);
      background: color-mix(in srgb, var(--background) 75%, transparent);
      inset: 0;
      pointer-events: auto;
      position: fixed;
      z-index: 2147483646;
    }

    [data-slot="alert-dialog-content"] {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
      box-sizing: border-box;
      color: var(--card-foreground);
      display: grid;
      font: 500 14px/1.45 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      gap: 14px;
      left: 50%;
      max-width: calc(100vw - 32px);
      max-height: calc(100dvh - 32px);
      overflow: auto;
      padding: 18px;
      pointer-events: auto;
      position: fixed;
      top: 50%;
      transform: translate(-50%, -50%);
      width: min(420px, calc(100vw - 32px));
      z-index: 2147483647;
    }

    [data-slot="alert-dialog-header"] {
      display: grid;
      gap: 6px;
    }

    [data-slot="alert-dialog-title"] {
      color: var(--card-foreground);
      font-size: 15px;
      font-weight: 700;
      line-height: 1.25;
      margin: 0;
    }

    [data-slot="alert-dialog-description"] {
      color: var(--muted-foreground);
      font-size: 13px;
      line-height: 1.45;
      margin: 0;
    }

    .atlas-referrer-open-url {
      background: var(--muted);
      border-radius: 6px;
      color: var(--secondary-foreground);
      font-size: 12px;
      overflow: hidden;
      padding: 9px 10px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    [data-slot="alert-dialog-footer"] {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: flex-end;
    }

    [data-slot="alert-dialog-action"],
    [data-slot="alert-dialog-cancel"] {
      appearance: none;
      border: 1px solid transparent;
      border-radius: var(--radius);
      cursor: pointer;
      font: 700 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      min-height: 34px;
      padding: 0 12px;
    }

    [data-slot="alert-dialog-action"] {
      background: var(--primary);
      color: var(--primary-foreground);
    }

    [data-slot="alert-dialog-cancel"] {
      background: var(--background);
      border-color: var(--border);
      color: var(--foreground);
    }

    [data-slot="alert-dialog-action"]:hover,
    [data-slot="alert-dialog-action"]:focus-visible {
      background: var(--primary-hover);
    }

    [data-slot="alert-dialog-cancel"]:hover,
    [data-slot="alert-dialog-cancel"]:focus-visible {
      background: var(--muted-hover);
      border-color: var(--ring);
    }

    [data-atlas-widget-settings] {
      opacity: 0;
      transition: opacity 150ms ease, display 150ms allow-discrete, overlay 150ms allow-discrete;
    }

    [data-atlas-widget-settings][open] { opacity: 1; }

    @starting-style {
      [data-atlas-widget-settings][open] { opacity: 0; }
    }

    [data-atlas-widget-settings]:not([open]) :is([data-slot="alert-dialog-overlay"], [data-slot="alert-dialog-content"]) {
      pointer-events: none;
    }

    @media (prefers-reduced-motion: reduce) {
      [data-atlas-widget-settings] { transition: none; }
    }

    .atlas-widget-setting { display: grid; gap: 7px; }
    .atlas-widget-setting-label { font-weight: 700; }
    .atlas-widget-setting-options { display: flex; flex-wrap: wrap; gap: 4px; }
    .atlas-widget-setting-options button {
      appearance: none;
      background: var(--background);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      color: inherit;
      cursor: pointer;
      font: inherit;
      min-height: 34px;
      padding: 0 10px;
    }
    .atlas-widget-setting-options button:hover:not(:disabled) { background: var(--muted-hover); border-color: var(--ring); }
    .atlas-widget-setting-options button[aria-pressed="true"] {
      background: var(--primary);
      border-color: transparent;
      color: var(--primary-foreground);
    }
    .atlas-widget-setting-options button[aria-pressed="true"]:hover:not(:disabled) { background: var(--primary-hover); }
    [data-atlas-widget-settings] button:disabled,
    [data-atlas-widget-settings] button[aria-disabled="true"] { cursor: default; opacity: 0.55; }
    .atlas-widget-setting p, .atlas-widget-setting-error { color: var(--content-unsafe); margin: 0; }
    [data-slot="alert-dialog-content"] button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .atlas-widget-file {
      border-bottom: 1px solid var(--border);
      display: grid;
      gap: 8px;
      padding-bottom: 14px;
    }
    .atlas-widget-file-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .atlas-widget-icon-action { align-items: center; display: inline-flex; gap: 6px; }
    .atlas-widget-delete { background: var(--destructive); color: var(--destructive-foreground); }
    .atlas-widget-delete:hover,
    .atlas-widget-delete:focus-visible { background: var(--destructive-hover); }

    @media (pointer: coarse) {
      [data-atlas-widget-settings] button { min-height: 44px; }
    }
  `;
}
