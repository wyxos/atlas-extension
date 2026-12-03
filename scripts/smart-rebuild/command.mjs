import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function appendLog(descriptor, value) {
  const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const remaining = 16 * 1024 ** 2 - fs.fstatSync(descriptor).size;
  if (remaining <= 0) return;
  const marker = Buffer.from('\n[Atlas log truncated at 16 MiB.]\n');
  const kept = chunk.subarray(0, Math.max(0, remaining - marker.length));
  fs.writeSync(descriptor, kept);
  if (kept.length < chunk.length) fs.writeSync(descriptor, marker);
}
export function appendLogFile(file, value) {
  const descriptor = fs.openSync(file, 'a');
  try { appendLog(descriptor, value); } finally { fs.closeSync(descriptor); }
}

export class CommandFailure extends Error {
  constructor(name, args, exitCode, signal, diagnostics) {
    super(`${name} failed (${signal ?? exitCode}).`);
    Object.assign(this, { command: name, args, exitCode, signal, diagnostics });
  }
}

export async function command(name, args, { cwd, env, logFile, status = () => {}, redactOutput, captureStdout = false, stdin = 'pipe', frontendOnly = false }) {
  if (!['pipe', 'ignore'].includes(stdin)) throw new Error('Invalid command input mode.');
  if (typeof frontendOnly !== 'boolean') throw new Error('Invalid command resource mode.');
  const descriptor = fs.openSync(logFile, 'a');
  appendLog(descriptor, `\n> ${name} ${args.join(' ')}\n`);
  let captured = '';
  try {
    return await new Promise((resolve, reject) => {
      const managed = env.ATLAS_BUILD_CONTROLLER;
      // The supervisor's pipe carries liveness, but prompt-based CLIs require
      // EOF on their own input. Close only the leaf command's input stream.
      const leaf = managed && stdin === 'ignore'
        ? [process.execPath, path.join(import.meta.dirname, 'closed-input.mjs'), name, ...args] : [name, ...args];
      const program = managed ? process.execPath : name;
      const parameters = managed ? [path.join(managed, 'scripts', 'runtime-launcher.mjs'), 'runtime:external', ...leaf] : args;
      const childEnvironment = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== 'ATLAS_COMMAND_FRONTEND_ONLY'));
      const child = spawn(program, parameters, { cwd, env: { ...childEnvironment, ATLAS_COMMAND_CWD: cwd,
        ...(frontendOnly ? { ATLAS_COMMAND_FRONTEND_ONLY: '1' } : {}),
        ...(redactOutput ? { ATLAS_COMMAND_OUTPUT_OWNER: 'redacted-outer' } : {}) },
        windowsHide: true, stdio: [managed ? 'pipe' : stdin, 'pipe', 'pipe'] });
      let tail = '', stdout = '';
      const reported = new Set();
      const capture = (chunk) => {
        if (!chunk?.length) return;
        // Codex output is redacted as one bounded stream at completion so secrets
        // split between chunks cannot leak through per-chunk replacement.
        if (redactOutput) captured = (captured + chunk.toString()).slice(-16 * 1024 ** 2);
        else appendLog(descriptor, chunk);
        tail = (tail + chunk.toString()).slice(-64 * 1024);
        for (const [marker, message] of [
          ['Preparing importer resources...', 'Desktop: preparing importer resources'],
          ['Waiting for the Extension checks before installing', 'Desktop: waiting for the Extension checks'],
          ['Requesting graceful shutdown', 'Desktop: waiting for Atlas to close'],
          ['Installing and reopening Atlas silently', 'Desktop: installing and reopening'],
        ]) {
          if (!reported.has(marker) && tail.includes(marker)) { reported.add(marker); status(message); }
        }
      };
      child.stdout.on('data', chunk => {
        if (captureStdout) stdout = (stdout + chunk.toString()).slice(-64 * 1024);
        capture(chunk);
      });
      child.stderr.on('data', capture);
      child.on('error', reject);
      child.on('close', (code, signal) => code === 0 ? resolve(captureStdout ? { stdout } : undefined)
        : reject(new CommandFailure(name, args, code, signal, redactOutput ? redactOutput(tail) : tail)));
    });
  } finally {
    if (redactOutput) appendLog(descriptor, redactOutput(captured));
    fs.closeSync(descriptor);
  }
}

