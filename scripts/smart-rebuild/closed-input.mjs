import { spawn } from 'node:child_process';

// The managed supervisor retains its liveness pipe. Only the tool sees EOF,
// so Codex exec can begin without waiting for additional prompt text.
const child = spawn(process.argv[2], process.argv.slice(3), {
  windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
});
child.once('error', () => {
  console.error('Repair command could not start.');
  process.exitCode = 1;
});
child.once('close', code => { process.exitCode = code ?? 1; });
