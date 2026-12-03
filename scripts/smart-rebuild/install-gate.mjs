import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const heldMessage = 'Installation was held because the Extension did not pass its checks.';

// Desktop bundles the captured Extension, so a Desktop build that overlaps the
// Extension checks must not install until they pass. Older installer scripts
// have no gate; those updates keep the sequential order.
export function supportsInstallGate(desktopRoot) {
  try {
    return fs.readFileSync(path.join(desktopRoot, 'scripts', 'rebuild-and-run-installer.ps1'), 'utf8')
      .includes('ATLAS_INSTALL_GATE');
  } catch { return false; }
}

// The installer connects to this named pipe after building and blocks on one
// line: "install" lets it continue; anything else, or a closed pipe, holds it.
export async function openInstallGate(decision) {
  const name = `atlas-install-gate-${randomUUID()}`;
  const sockets = new Set();
  const answer = decision.then(value => value === 'install' ? 'install' : 'hold', () => 'hold');
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    answer.then(value => socket.end(`${value}\n`));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(`\\\\.\\pipe\\${name}`, resolve);
  });
  return {
    name,
    close: () => new Promise(resolve => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}
