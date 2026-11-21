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

    [data-atlas-widget-settings] [data-slot="alert-dialog-content"] {
      color-scheme: dark;
      font-weight: 400;
      width: min(340px, calc(100vw - 32px));
      gap: 0;
      padding: 0;
    }

    [data-atlas-widget-settings] [data-slot="alert-dialog-header"] {
      align-items: center;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      padding: 9px 10px 9px 14px;
    }

    [data-atlas-widget-settings] [data-slot="alert-dialog-title"] {
      align-items: center;
      display: flex;
      font-size: 14px;
      gap: 9px;
    }

    .atlas-widget-options-close,
    .atlas-widget-option {
      appearance: none;
      background: transparent;
      border: 0;
      border-radius: var(--radius);
      color: inherit;
      cursor: pointer;
      font: inherit;
      text-align: left;
    }
    .atlas-widget-options-close { display: grid; min-height: 30px; min-width: 30px; padding: 0; place-items: center; }
    .atlas-widget-options-list { padding: 5px 7px 7px; }
    .atlas-widget-option {
      align-items: center;
      box-sizing: border-box;
      display: flex;
      gap: 10px;
      min-height: 38px;
      padding: 6px 9px;
      width: 100%;
    }
    .atlas-widget-option > svg,
    .atlas-widget-options-close > svg,
    [data-atlas-widget-settings] [data-slot="alert-dialog-title"] > svg {
      color: var(--muted-foreground);
      flex-shrink: 0;
    }
    .atlas-widget-options-close:hover,
    .atlas-widget-option:hover:not(:disabled, [aria-disabled="true"], :has(input:disabled, input[aria-disabled="true"])),
    .atlas-widget-close-tab-choice:hover:not(:has(:disabled, [aria-disabled="true"])) { background: var(--muted-hover); }
    .atlas-widget-option:disabled,
    .atlas-widget-option[aria-disabled="true"],
    .atlas-widget-batch:has(input:disabled),
    .atlas-widget-close-tab-choice:has(:disabled) { cursor: default; opacity: 0.55; }
    [data-slot="alert-dialog-content"] button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .atlas-widget-option:focus-visible,
    .atlas-widget-batch:has(input:focus-visible),
    .atlas-widget-close-tab-choice:has(input:focus-visible) { outline: 2px solid var(--ring); outline-offset: -2px; }

    .atlas-widget-option-current {
      color: var(--muted-foreground);
      font-size: 12px;
      margin-inline-start: auto;
      text-align: end;
    }
    .atlas-widget-close-tab [aria-expanded="true"] .atlas-widget-option-current { visibility: hidden; }
    .atlas-widget-option-chevron { transform: rotate(-90deg); transition: transform 160ms ease-out; }
    .atlas-widget-close-tab [aria-expanded="true"] .atlas-widget-option-chevron { transform: rotate(0); }
    .atlas-widget-close-tab-choices {
      border-inline-start: 1px solid var(--border);
      display: grid;
      gap: 1px;
      margin: 0 0 5px 17px;
      padding-inline-start: 9px;
    }
    .atlas-widget-close-tab-choice {
      align-items: center;
      border-radius: var(--radius);
      box-sizing: border-box;
      cursor: pointer;
      display: flex;
      gap: 9px;
      min-height: 33px;
      padding: 2px 8px;
    }
    .atlas-widget-close-tab-choice:has(:checked) {
      background: color-mix(in srgb, var(--primary) 14%, var(--card));
      color: var(--secondary-foreground);
    }
    .atlas-widget-close-tab-choice input {
      accent-color: var(--primary);
      flex: 0 0 15px;
      height: 15px;
      margin: 0;
      width: 15px;
    }
    .atlas-widget-close-tab-choice input:focus-visible { outline: none; }

    .atlas-widget-batch:has(input[aria-disabled="true"]) { cursor: wait; }
    .atlas-widget-batch-copy { display: grid; flex: 1; gap: 2px; min-width: 0; }
    .atlas-widget-batch-copy > :last-child { color: var(--muted-foreground); font-size: 12px; }
    .atlas-widget-batch input {
      accent-color: var(--primary);
      flex: 0 0 15px;
      height: 15px;
      margin: 0;
      width: 15px;
    }
    .atlas-widget-batch input:focus-visible { outline: none; }

    .atlas-widget-close-tab-content {
      display: grid;
      grid-template-rows: 1fr;
      transition: grid-template-rows 160ms ease-out, visibility 160ms;
    }
    .atlas-widget-close-tab-content[inert] { grid-template-rows: 0fr; visibility: hidden; }
    .atlas-widget-close-tab-body { min-height: 0; overflow: hidden; }

    .atlas-widget-option-danger { border-top: 1px solid var(--border); margin-top: 5px; padding-top: 5px; }
    .atlas-widget-option-danger .atlas-widget-option,
    .atlas-widget-option-danger .atlas-widget-option > svg {
      color: color-mix(in srgb, var(--content-unsafe) 74%, var(--foreground));
    }
    .atlas-widget-option-danger .atlas-widget-option:hover:not([aria-disabled="true"]) {
      background: color-mix(in srgb, var(--destructive) 30%, var(--card));
    }
    .atlas-widget-option-error { color: var(--content-unsafe); margin: 4px 9px; }

    @media (pointer: coarse) {
      .atlas-widget-options-close,
      .atlas-widget-option,
      .atlas-widget-close-tab-choice { min-height: 44px; }
      .atlas-widget-options-close { min-width: 44px; }
    }

    @media (prefers-reduced-motion: reduce) {
      .atlas-widget-option-chevron { transition: none; }
      .atlas-widget-close-tab-content { transition: none; }
    }
  `;
}
