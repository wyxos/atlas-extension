export function getAssetPayloadStyles() {
  return `
    .atlas-asset-payload {
      display: flex;
      flex: 1 1 0;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
    }

    .atlas-asset-payload-tools {
      align-items: center;
      display: flex;
      flex: 0 0 auto;
      flex-wrap: wrap;
      gap: 8px 16px;
      padding: 10px 16px;
    }

    .atlas-asset-payload-tools label { align-items: center; display: flex; font-size: 13px; gap: 8px; }

    .atlas-asset-payload-tools select {
      background: var(--background);
      border: 1px solid var(--input);
      border-radius: 3px;
      color: var(--foreground);
      color-scheme: dark;
      font: inherit;
      height: 32px;
      padding: 0 8px;
    }

    .atlas-asset-payload-refresh, .atlas-asset-payload-button {
      align-items: center;
      appearance: none;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 3px;
      color: var(--foreground);
      cursor: pointer;
      display: inline-flex;
      font: inherit;
      height: 32px;
      justify-content: center;
    }

    .atlas-asset-payload-refresh { margin-left: auto; padding: 0; width: 32px; }
    .atlas-asset-payload-button { border-color: var(--border); padding: 0 12px; }
    :is(.atlas-asset-payload-refresh, .atlas-asset-payload-button):hover:not(:disabled) { background: var(--muted-hover); }
    .atlas-asset-payload-refresh:disabled { cursor: wait; opacity: 0.55; }
    .atlas-asset-payload :focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    .atlas-asset-payload-state { align-items: center; display: flex; gap: 12px; padding: 8px 16px; }
    .atlas-asset-payload-error { color: var(--content-unsafe); margin: 0; overflow-wrap: anywhere; padding: 8px 16px; }

    .atlas-asset-payload-json {
      color-scheme: dark;
      flex: 1 1 0;
      font: 400 13px/1.6 ui-monospace, "Cascadia Code", Consolas, monospace;
      font-variant-ligatures: none;
      min-height: 0;
      overflow: auto;
      overscroll-behavior: contain;
      padding: 4px 16px 16px;
    }

    .atlas-asset-payload-json:focus-visible { outline-offset: -2px; }

    /* Wrapped lines hang under their own value. */
    .atlas-asset-payload-json > div {
      overflow-wrap: anywhere;
      padding-left: var(--indent);
      text-indent: calc(var(--indent) * -1);
      white-space: pre-wrap;
    }

    .atlas-json-key { color: #9cc9ff; }
    .atlas-json-string { color: #7fd6a8; }
    .atlas-json-number { color: var(--content-warning); }
    .atlas-json-constant { color: #d3a4ff; }
    .atlas-json-mark { color: #7c879c; }

    .atlas-asset-payload-json a {
      color: var(--primary);
      text-decoration: underline;
      text-decoration-color: color-mix(in srgb, var(--primary) 45%, transparent);
      text-underline-offset: 3px;
    }

    .atlas-asset-payload-json a:hover { color: var(--primary-hover); text-decoration-color: currentColor; }
  `;
}
