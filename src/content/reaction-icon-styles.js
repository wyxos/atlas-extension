// Match Atlas Feed's ghost buttons and selected reaction treatments.
export function getReactionIconStyles() {
  return `
    .atlas-static-icon {
      align-items: center;
      appearance: none;
      background: transparent;
      border: 0;
      border-radius: var(--radius);
      color: var(--foreground);
      cursor: pointer;
      display: inline-flex;
      justify-content: center;
      padding: 4px;
      pointer-events: auto;
    }

    :is(.atlas-static-icon, .atlas-asset-sheet-reaction) {
      transition: background-color 200ms ease-out, color 200ms ease-out;
    }
    :is(.atlas-static-icon, .atlas-asset-sheet-reaction):hover:not(:disabled) {
      background-color: var(--muted-hover);
    }
    :is(.atlas-static-icon, .atlas-asset-sheet-reaction):focus-visible {
      outline: 2px solid var(--ring);
      outline-offset: -2px;
    }

    [data-reaction] {
      --reaction-fill: var(--destructive);
      --reaction-hover: var(--destructive-hover);
      --reaction-text: var(--destructive-foreground);
    }
    [data-reaction="like"] {
      --reaction-fill: var(--primary);
      --reaction-hover: var(--primary-hover);
      --reaction-text: var(--primary-foreground);
    }
    [data-reaction="funny"] {
      --reaction-fill: var(--accent);
      --reaction-hover: color-mix(in srgb, var(--accent) 85%, transparent);
      --reaction-text: var(--accent-foreground);
    }
    :is(button[aria-pressed="true"], .atlas-referrer-reaction)[data-reaction] {
      background-color: var(--reaction-fill);
      color: var(--reaction-text);
    }
    button[data-reaction][aria-pressed="true"]:hover:not(:disabled) {
      background-color: var(--reaction-hover);
    }

    .atlas-static-icon:disabled {
      cursor: wait;
      opacity: 0.5;
    }

    .atlas-static-icon svg {
      display: block;
      height: 18px;
      width: 18px;
    }

    @media (prefers-reduced-motion: reduce) {
      :is(.atlas-static-icon, .atlas-asset-sheet-reaction) { transition: none; }
    }
  `;
}
