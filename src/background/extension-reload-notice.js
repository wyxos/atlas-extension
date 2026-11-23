export function showExtensionReloadNotice(
  notice = {},
  reloadAllRequestType = 'atlas-extension.reload-all-tabs',
) {
  const hostId = 'atlas-extension-reload-notice';
  const existingHost = document.getElementById(hostId);

  existingHost?.remove();

  const host = document.createElement('div');
  const shadowRoot = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  const overlay = document.createElement('div');
  const dialog = document.createElement('section');
  const title = document.createElement('h2');
  const description = document.createElement('p');
  const footer = document.createElement('div');
  const cancelButton = document.createElement('button');
  const reloadButton = document.createElement('button');
  const reloadAllButton = document.createElement('button');
  const version = typeof notice?.version === 'string' && notice.version.trim() !== ''
    ? ` ${notice.version.trim()}`
    : '';

  host.id = hostId;
  style.textContent = `
    :host {
      all: initial;
      color-scheme: dark;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    .atlas-reload-overlay {
      backdrop-filter: blur(3px);
      background: rgba(0, 0, 0, 0.52);
      inset: 0;
      position: fixed;
      z-index: 2147483646;
    }

    .atlas-reload-dialog {
      background: #111827;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 8px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
      box-sizing: border-box;
      color: #f9fafb;
      display: grid;
      gap: 14px;
      left: 50%;
      max-width: calc(100vw - 32px);
      padding: 18px;
      position: fixed;
      top: 50%;
      transform: translate(-50%, -50%);
      width: min(420px, calc(100vw - 32px));
      z-index: 2147483647;
    }

    h2 {
      color: #f9fafb;
      font-size: 15px;
      font-weight: 700;
      line-height: 1.25;
      margin: 0;
    }

    p {
      color: #d1d5db;
      font-size: 13px;
      line-height: 1.45;
      margin: 0;
    }

    .atlas-reload-footer {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: flex-end;
    }

    button {
      appearance: none;
      border: 0;
      border-radius: 6px;
      cursor: pointer;
      font: 700 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      min-height: 34px;
      padding: 0 12px;
    }

    button:focus-visible {
      outline: 2px solid #93c5fd;
      outline-offset: 2px;
    }

    .atlas-reload-cancel {
      background: rgba(255, 255, 255, 0.12);
      color: #f9fafb;
    }

    .atlas-reload-cancel:hover {
      background: rgba(255, 255, 255, 0.2);
    }

    .atlas-reload-action {
      background: #0466c8;
      color: #fff;
    }

    .atlas-reload-action:hover {
      background: #0f85fa;
    }

    .atlas-reload-all {
      background: transparent;
      box-shadow: inset 0 0 0 1px rgba(147, 197, 253, 0.72);
      color: #bfdbfe;
    }

    .atlas-reload-all:hover {
      background: rgba(59, 130, 246, 0.16);
    }

    @media (max-width: 440px) {
      .atlas-reload-footer button {
        flex: 1 1 100%;
      }
    }
  `;
  overlay.className = 'atlas-reload-overlay';
  dialog.className = 'atlas-reload-dialog';
  dialog.setAttribute('aria-describedby', 'atlas-extension-reload-description');
  dialog.setAttribute('aria-labelledby', 'atlas-extension-reload-title');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('role', 'dialog');
  title.id = 'atlas-extension-reload-title';
  title.textContent = 'Extension reloaded';
  description.id = 'atlas-extension-reload-description';
  description.textContent = `Atlas Extension${version} has reloaded. Reload this tab so the page starts from the latest extension runtime.`;
  footer.className = 'atlas-reload-footer';
  cancelButton.className = 'atlas-reload-cancel';
  cancelButton.type = 'button';
  cancelButton.textContent = 'Dismiss';
  reloadButton.className = 'atlas-reload-action';
  reloadButton.type = 'button';
  reloadButton.textContent = 'Reload tab';
  reloadAllButton.className = 'atlas-reload-all';
  reloadAllButton.type = 'button';
  reloadAllButton.textContent = 'Reload all active tabs';

  cancelButton.addEventListener('click', () => host.remove());
  reloadButton.addEventListener('click', () => {
    host.remove();
    window.location.reload();
  });
  reloadAllButton.addEventListener('click', () => {
    host.remove();

    try {
      const request = globalThis.chrome?.runtime?.sendMessage?.({
        type: reloadAllRequestType,
      });

      request?.catch?.(() => window.location.reload());

      if (request === undefined) {
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
  host.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      host.remove();
    }
  });

  footer.append(cancelButton, reloadAllButton, reloadButton);
  dialog.append(title, description, footer);
  shadowRoot.append(style, overlay, dialog);
  (document.body ?? document.documentElement).append(host);
  reloadButton.focus();
}
