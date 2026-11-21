export function getOverlayDragStyles() {
  return `
    .atlas-static-drag-handle {
      align-items: center;
      appearance: none;
      background: rgba(255, 255, 255, 0.08);
      border: 0;
      border-radius: 4px;
      color: rgba(255, 255, 255, 0.78);
      cursor: grab;
      display: inline-flex;
      height: 22px;
      justify-content: center;
      padding: 0;
      pointer-events: auto;
      touch-action: none;
    }
    .atlas-static-drag-handle:active { cursor: grabbing; }
    .atlas-static-drag-handle:hover,
    .atlas-static-drag-handle:focus-visible {
      background: rgba(255, 255, 255, 0.2);
      color: #fff;
      outline: 2px solid var(--ring);
      outline-offset: -2px;
    }
  `;
}
