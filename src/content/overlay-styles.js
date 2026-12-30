import { getOverlayDialogStyles } from './overlay-dialog-styles.js';
import { getAssetPayloadStyles } from './asset-payload-styles.js';
import { getAssetSheetStyles } from './asset-sheet-styles.js';
import { getOverlayDragStyles } from './overlay-drag-styles.js';
import { getOverlayNoticeStyles } from './overlay-notice-styles.js';
import { getCollectionProgressStyles } from './collection-progress-styles.js';
import { atlasDarkThemeCss } from '../shared/theme-tokens.js';
import { getReactionIconStyles } from './reaction-icon-styles.js';

const badgeAttribute = 'data-atlas-asset-badge';

export function createOverlayStyles(documentContext = document) {
  const style = documentContext.createElement('style');

  style.textContent = getOverlayStyles();

  return style;
}

export function getOverlayStyles() {
  return `
    ${atlasDarkThemeCss}
    [${badgeAttribute}] {
      align-items: center;
      backdrop-filter: blur(4px);
      background: rgba(0, 0, 0, 0.6);
      border-radius: 8px;
      box-sizing: border-box;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.35);
      color: #fff;
      flex-direction: column;
      font: 600 12px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      gap: 4px;
      justify-content: center;
      overflow: hidden;
      padding: 4px 6px 5px;
      pointer-events: none;
      position: fixed;
      transform: translate(-50%, -100%);
      width: 300px;
      z-index: 2147483645;
    }

    ${getOverlayDragStyles()}

    ${getOverlayNoticeStyles()}

    ${getCollectionProgressStyles()}

    [${badgeAttribute}]:has(.atlas-static-progress) { padding-bottom: 16px; }

    .atlas-static-meta {
      align-items: center;
      display: grid;
      font-size: 11px;
      gap: 4px;
      grid-template-columns: minmax(0, 1fr) 26px minmax(0, 1fr) auto;
      line-height: 1.2;
      overflow: hidden;
      pointer-events: auto;
      white-space: nowrap;
      width: 100%;
    }

    .atlas-static-meta span {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .atlas-static-timestamp {
      font-size: 10px;
      opacity: 0.92;
      text-align: right;
    }

    .atlas-static-asset-kind { grid-area: 1 / 1; }
    .atlas-static-meta .atlas-static-drag-handle { grid-area: 1 / 2; }
    .atlas-static-timestamp { grid-area: 1 / 3; }
    .atlas-static-meta .atlas-static-settings { grid-area: 1 / 4; }
    .atlas-static-meta .atlas-static-drag-handle,
    .atlas-static-timestamp,
    .atlas-flip-close-chip { transition: opacity 120ms ease-out; }
    /* Spans the handle and timestamp columns, which fade beneath it while held. */
    .atlas-flip-close-chip {
      align-items: center;
      grid-area: 1 / 2 / 2 / 4;
      justify-self: end;
      pointer-events: none;
      background: var(--flip-close-fill);
      border-radius: var(--radius);
      color: var(--flip-close-text);
      display: inline-flex;
      font-size: 10px;
      font-weight: 700;
      gap: 3px;
      line-height: 14px;
      max-width: 100%;
      opacity: 0;
      padding: 0 5px;
    }
    .atlas-flip-close-chip svg { flex: 0 0 auto; }
    .atlas-flip-close-stays { --flip-close-fill: var(--accent); --flip-close-text: var(--accent-foreground); }
    .atlas-flip-close-closes { --flip-close-fill: var(--primary); --flip-close-text: var(--primary-foreground); }
    [${badgeAttribute}].atlas-flip-close-stays,
    [${badgeAttribute}].atlas-flip-close-closes {
      outline: 1.5px solid transparent;
      outline-offset: -1.5px;
      transition: outline-color 120ms ease-out;
    }
    [${badgeAttribute}][data-flip-close-held] { outline-color: var(--flip-close-fill); }
    [data-flip-close-held] .atlas-static-meta .atlas-static-drag-handle,
    [data-flip-close-held] .atlas-static-timestamp { opacity: 0; }
    [data-flip-close-held] .atlas-flip-close-chip { opacity: 1; }

    .atlas-static-asset-kind {
      align-items: center;
      display: inline-flex;
      gap: 4px;
      min-width: 0;
    }

    .atlas-static-asset-kind svg {
      flex: 0 0 auto;
    }

    .atlas-static-icons,
    .atlas-static-icon-group,
    .atlas-static-rating-group {
      align-items: center;
      display: flex;
      gap: 1px;
      justify-content: center;
    }

    .atlas-static-icons {
      flex-wrap: wrap;
      min-width: 0;
      pointer-events: auto;
      width: 100%;
    }

    .atlas-static-rating-divider {
      background: rgb(255 255 255 / 32%);
      height: 16px;
      margin-inline: 3px;
      width: 1px;
    }

    ${getReactionIconStyles()}

    .atlas-static-icons .atlas-static-icon { padding: 3px; }
    .atlas-static-settings svg { width: 14px; height: 14px; }
    .atlas-static-rating { color: var(--destructive-foreground); }
    .atlas-static-rating[data-rating="sfw"] {
      --rating-fill: var(--content-safe-action);
      --rating-hover: var(--content-safe-action-hover);
      --rating-draft: var(--content-safe);
    }
    .atlas-static-rating[data-rating="sketchy"] {
      --rating-fill: var(--content-sketchy-action);
      --rating-hover: var(--content-sketchy-action-hover);
      --rating-draft: var(--content-warning);
    }
    .atlas-static-rating[data-rating="nsfw"] {
      --rating-fill: var(--destructive);
      --rating-hover: var(--destructive-hover);
      --rating-draft: var(--content-unsafe);
    }
    .atlas-static-rating[aria-pressed="true"] { background-color: var(--rating-fill); }
    .atlas-static-rating[aria-pressed="true"]:hover:not(:disabled) { background-color: var(--rating-hover); }
    .atlas-static-rating.atlas-static-rating-draft {
      background-color: transparent;
      color: var(--rating-draft);
      outline: 1px dashed currentColor;
      outline-offset: -1px;
    }
    .atlas-static-rating.atlas-static-rating-draft:hover:not(:disabled) { background-color: var(--muted-hover); }
    .atlas-static-rating[aria-disabled="true"] { cursor: wait; }

    [${badgeAttribute}] button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }

    @media (pointer: coarse) {
      [${badgeAttribute}] .atlas-static-icon,
      .atlas-static-drag-handle { min-height: 44px; min-width: 44px; }
      .atlas-static-meta { grid-template-columns: minmax(0, 1fr) 44px minmax(0, 1fr) auto; }
      .atlas-static-icon-group { flex-wrap: wrap; gap: 0; }
    }

    @media (prefers-reduced-motion: reduce) {
      .atlas-static-progress-fill { transition: none !important; }
      .atlas-static-spinner { animation: none !important; }
      [${badgeAttribute}],
      .atlas-static-meta .atlas-static-drag-handle,
      .atlas-static-timestamp,
      .atlas-flip-close-chip { transition: none !important; }
    }

    .atlas-static-spinner {
      animation: atlas-badge-spin 0.8s linear infinite;
    }

    @keyframes atlas-badge-spin {
      from {
        transform: rotate(0deg);
      }

      to {
        transform: rotate(360deg);
      }
    }

    .atlas-static-progress {
      background: rgba(255,255,255,0.16);
      border-radius: 0 0 8px 8px;
      bottom: 0;
      height: 13px;
      left: 0;
      overflow: hidden;
      pointer-events: auto;
      position: absolute;
      right: 0;
    }

    .atlas-static-progress-fill {
      inset: 0;
      position: absolute;
      transform-origin: left;
      transition: transform 180ms ease;
    }

    .atlas-static-progress-fill-idle { background: transparent; }
    .atlas-static-progress-fill-active { background: var(--primary); }
    .atlas-static-progress-fill-success { background: var(--content-safe-action); }
    .atlas-static-progress-fill-danger { background: var(--destructive); }
    .atlas-static-progress-fill-warning { background: var(--content-sketchy-action); }
    .atlas-static-progress-fill-muted { background: var(--muted-hover); }

    .atlas-static-progress-text {
      align-items: center;
      color: #fff;
      display: flex;
      font-size: 9px;
      font-weight: 700;
      height: 100%;
      justify-content: center;
      line-height: 1;
      padding: 0 8px;
      position: relative;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
      text-transform: uppercase;
      white-space: nowrap;
      z-index: 1;
    }

    .atlas-static-cancel {
      align-items: center;
      background: rgba(0, 0, 0, 0.45);
      border: 0;
      border-radius: 0 0 8px 0;
      bottom: 0;
      color: #fff;
      cursor: pointer;
      display: flex;
      height: 13px;
      justify-content: center;
      margin: 0;
      padding: 0;
      pointer-events: auto;
      position: absolute;
      right: 0;
      width: 24px;
      z-index: 2;
    }
    .atlas-static-cancel:hover:not([aria-disabled]) { background: var(--destructive); }
    .atlas-static-cancel[aria-disabled] { cursor: wait; }
    @media (pointer: coarse) {
      /* Grow the touch area below the widget, clear of the reaction buttons. */
      .atlas-static-cancel::after { content: ""; inset: 0 0 -31px -20px; position: absolute; }
    }

    ${getAssetSheetStyles()}
    ${getAssetPayloadStyles()}


    [data-atlas-referrer-badge] {
      align-items: center;
      backdrop-filter: blur(4px);
      background: rgba(0, 0, 0, 0.68);
      border-radius: 6px;
      box-sizing: border-box;
      box-shadow: 0 8px 18px rgba(0, 0, 0, 0.32);
      color: #fff;
      display: flex;
      flex-direction: column;
      font: 600 11px/1.2 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      height: 50px;
      justify-content: center;
      padding: 5px 5px 8px;
      pointer-events: none;
      position: fixed;
      transform: translate(-100%, -100%);
      width: 40px;
      z-index: 2147483645;
    }

    [data-atlas-referrer-badge] .atlas-referrer-dismiss {
      background: var(--background);
      bottom: calc(100% + 2px);
      height: 24px;
      position: absolute;
      right: 0;
      width: 24px;
    }

    @media (pointer: coarse) {
      [data-atlas-referrer-badge] .atlas-referrer-dismiss { height: 44px; width: 44px; }
    }

    .atlas-referrer-status {
      align-items: center;
      display: flex;
      justify-content: center;
      width: 100%;
    }

    .atlas-referrer-reaction {
      align-items: center;
      border-radius: 4px;
      display: inline-flex;
      flex: 0 0 auto;
      justify-content: center;
      padding: 2px;
    }

    .atlas-referrer-reaction-downloaded {
      background: var(--secondary);
      color: var(--content-safe);
    }

    .atlas-referrer-reaction-current-page {
      background: var(--secondary);
      color: var(--secondary-foreground);
    }

    .atlas-referrer-reaction-opened-elsewhere {
      background: var(--muted-hover);
      color: var(--foreground);
    }

    .atlas-referrer-reaction svg {
      display: block;
      height: 30px;
      width: 30px;
    }

    .atlas-referrer-progress {
      background: rgba(255,255,255,0.16);
      border-radius: 0 0 6px 6px;
      bottom: 0;
      height: 6px;
      left: 0;
      overflow: hidden;
      position: absolute;
      right: 0;
    }

    ${getOverlayDialogStyles()}
  `;
}
