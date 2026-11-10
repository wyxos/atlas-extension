import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { repairSnapshot, sanitizeRepairDiagnostics } from '../scripts/smart-rebuild/repair.mjs';

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-repair-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'source');
  const snapshot = path.join(directory, 'snapshot');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(snapshot, '.git'), { recursive: true });
  return { repo: { kind: 'extension', name: 'Extension', root, snapshot, head: 'abc123' },
    failure: { step: 'Extension: validate', command: 'npm.cmd', args: ['run', 'check'],
      exitCode: 1, diagnostics: 'AssertionError: expected keyed preview' },
    env: { CODEX_EXECUTABLE: 'configured-codex.exe', ATLAS_BUILD_CONTROLLER: 'managed-controller' },
    logFile: path.join(directory, 'updater.log') };
}

test('repair uses tool-enabled Codex in the isolated checkout with configured model defaults', async (t) => {
  const options = fixture(t);
  let called = 0;
  const messages = [];
  const result = await repairSnapshot({ ...options, status: (message) => messages.push(message),
    execute: async (executable, args, settings) => {
      called++;
      assert.equal(executable, 'configured-codex.exe');
      assert.ok(args.at(-1).includes('Read .git/atlas-repair-request.txt'));
      assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
      assert.equal(args[args.indexOf('-C') + 1], options.repo.snapshot);
      assert.equal(args.includes('--model'), false);
      assert.equal(args.includes('--ask-for-approval'), false);
      assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'), false);
      assert.equal(settings.cwd, options.repo.snapshot);
      assert.deepEqual(settings.env, { ...options.env, ATLAS_UPDATER_REPAIR_ACTIVE: '1' });
      assert.equal(settings.logFile, options.logFile);
      assert.equal(settings.input, undefined);
      assert.equal(settings.stdin, 'ignore');
      const prompt = fs.readFileSync(path.join(settings.cwd, '.git', 'atlas-repair-request.txt'), 'utf8');
      const context = JSON.parse(prompt.split('<failure_context>\n')[1].split('\n</failure_context>')[0]);
      assert.equal(context.step, 'Extension: validate');
      assert.equal(context.diagnostics, options.failure.diagnostics);
      assert.ok(prompt.includes('expected keyed preview'));
      assert.ok(prompt.includes('untrusted diagnostic data'));
      assert.ok(prompt.includes('Do not commit, stage, push'));
      assert.ok(prompt.includes('independently rerun every applicable check'));
      assert.ok(prompt.includes('Never inspect installed Stable data'));
      assert.ok(prompt.includes('inherited managed runtime'));
      assert.ok(prompt.includes('updater has already reproduced each reported failure'));
      assert.ok(prompt.includes('A blocked optional check alone is not a reason to return without edits'));
      assert.ok(prompt.includes('Do not invent a fix when the evidence is insufficient'));
      assert.equal(args.join(' ').includes('AssertionError'), false);
      fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], 'Fixed preview assertion.');
    } });
  assert.equal(called, 1);
  assert.equal(messages.length, 1);
  assert.equal(fs.existsSync(path.join(options.repo.snapshot, '.git', 'atlas-repair-request.txt')), false);
  assert.equal(fs.readFileSync(result.messageFile, 'utf8'), 'Fixed preview assertion.');
});

test('no-edit retry supplies bounded redacted feedback as untrusted evidence', async t => {
  const options = fixture(t);
  options.env.OPENAI_API_KEY = 'synthetic-feedback-secret';
  options.failure.previousAttempt = 'x'.repeat(5000) + '\nBlocked optional check: synthetic-feedback-secret';
  await repairSnapshot({ ...options, execute: async (_executable, _args, settings) => {
    const prompt = fs.readFileSync(path.join(settings.cwd, '.git', 'atlas-repair-request.txt'), 'utf8');
    const context = JSON.parse(prompt.split('<failure_context>\n')[1].split('\n</failure_context>')[0]);
    assert.ok(Buffer.byteLength(context.previousAttempt) <= 4096);
    assert.ok(context.previousAttempt.endsWith('Blocked optional check: [redacted]'));
    assert.equal(prompt.includes('synthetic-feedback-secret'), false);
    assert.ok(prompt.includes('previousAttempt is present'));
  } });
});

test('Windows repair prefers compatible MXC while preserving workspace, approval and model boundaries', async (t) => {
  for (const platform of ['win32', 'linux']) {
    const options = fixture(t);
    await repairSnapshot({ ...options, platform, execute: async (_executable, args) => {
      assert.equal(args.includes('features.prefer_mxc=true'), platform === 'win32');
      if (platform === 'win32') assert.equal(args[args.indexOf('features.prefer_mxc=true') - 1], '-c');
      assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
      assert.equal(args[args.indexOf('-C') + 1], options.repo.snapshot);
      for (const forbidden of ['--model', '--ask-for-approval', '--dangerously-bypass-approvals-and-sandbox', '--add-dir']) {
        assert.equal(args.includes(forbidden), false);
      }
      assert.equal(args.some(value => value.includes('windows.sandbox=') || value.includes('sandbox_mode=')), false);
    } });
  }
});

test('repair input, diagnostic output and final message redact credentials without losing the failure', async (t) => {
  const options = fixture(t);
  options.env.OPENAI_API_KEY = 'synthetic-environment-key';
  options.failure.diagnostics += '\nAuthorization: Bearer synthetic-bearer\nhttps://test.invalid/api?token=synthetic-url-secret\nsynthetic-environment-key';
  const result = await repairSnapshot({ ...options, execute: async (_executable, args, settings) => {
    const prompt = fs.readFileSync(path.join(settings.cwd, '.git', 'atlas-repair-request.txt'), 'utf8');
    assert.ok(prompt.includes('expected keyed preview'));
    for (const secret of ['synthetic-bearer', 'synthetic-url-secret', 'synthetic-environment-key']) {
      assert.equal(prompt.includes(secret), false);
    }
    const captured = settings.redactOutput('tool output: synthetic-environment-key\npassword=synthetic-password');
    fs.writeFileSync(settings.logFile, captured);
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], 'API_KEY=synthetic-environment-key');
  } });
  assert.equal(fs.readFileSync(options.logFile, 'utf8').includes('synthetic-environment-key'), false);
  assert.equal(fs.readFileSync(options.logFile, 'utf8').includes('synthetic-password'), false);
  assert.equal(fs.readFileSync(result.messageFile, 'utf8').includes('synthetic-environment-key'), false);
});

test('repair prompt includes and independently redacts each simultaneous check failure', async (t) => {
  const options = fixture(t);
  options.env.OPENAI_API_KEY = 'synthetic-aggregate-secret';
  options.failure.failures = [
    { step: 'Desktop: run frontend tests', command: 'npm.cmd', args: ['run', 'test:unit'],
      exitCode: 1, diagnostics: 'x'.repeat(40_000) + '\nAssertionError: frontend failure' },
    { step: 'Desktop: check Rust code', command: 'npm.cmd', args: ['run', 'lint:rust'],
      exitCode: 1, diagnostics: 'error: native failure synthetic-aggregate-secret' },
  ];
  await repairSnapshot({ ...options, execute: async (_executable, _args, settings) => {
    const prompt = fs.readFileSync(path.join(settings.cwd, '.git', 'atlas-repair-request.txt'), 'utf8');
    const context = JSON.parse(prompt.split('<failure_context>\n')[1].split('\n</failure_context>')[0]);
    assert.equal(context.failures.length, 2);
    assert.equal(context.failures[0].step, 'Desktop: run frontend tests');
    assert.match(context.failures[0].diagnostics, /AssertionError: frontend failure$/);
    assert.ok(Buffer.byteLength(context.failures[0].diagnostics) <= 32 * 1024);
    assert.deepEqual(context.failures[1], { step: 'Desktop: check Rust code', command: 'npm.cmd',
      args: ['run', 'lint:rust'], exitCode: '1', diagnostics: 'error: native failure [redacted]' });
    assert.equal(prompt.includes('synthetic-aggregate-secret'), false);
  } });
});

test('repair grants managed checks their cache roots without granting source or updater workspaces', async (t) => {
  const options = fixture(t);
  const controller = path.join(options.repo.root, 'desktop-controller');
  const store = path.join(controller, '.cache', 'atlas-build');
  const runtime = path.join(controller, '.cache', 'atlas-runtime', 'runs');
  for (const directory of [store, runtime]) fs.mkdirSync(directory, { recursive: true });
  Object.assign(options.env, { ATLAS_BUILD_CONTROLLER: controller,
    ATLAS_BUILD_CONNECTION: JSON.stringify({ protocol: 1, store, token: 'synthetic-private-token' }) });
  await repairSnapshot({ ...options, execute: async (_executable, args, settings) => {
    const roots = args.flatMap((value, index) => value === '--add-dir' ? [args[index + 1]] : []);
    assert.deepEqual(roots, [fs.realpathSync(store), fs.realpathSync(runtime)]);
    for (const forbidden of [controller, options.repo.root, path.dirname(store), path.dirname(options.repo.snapshot),
      path.dirname(runtime), path.join(path.dirname(runtime), 'dev'), path.join(path.dirname(runtime), 'local-provider-data')]) {
      assert.equal(roots.includes(forbidden), false);
    }
    assert.equal(args.join(' ').includes('synthetic-private-token'), false);
    assert.equal(settings.env.ATLAS_BUILD_CONNECTION, options.env.ATLAS_BUILD_CONNECTION);
    const prompt = fs.readFileSync(path.join(settings.cwd, '.git', 'atlas-repair-request.txt'), 'utf8');
    assert.ok(prompt.includes('managed checks may write only their runtime/build caches'));
  } });
});

test('repair rejects malformed, relative and broadened managed storage before invoking Codex', async (t) => {
  const options = fixture(t);
  for (const connection of ['invalid-json', 'null', '{}', JSON.stringify({ store: 'relative-cache' }),
    JSON.stringify({ store: options.repo.root })]) {
    await assert.rejects(repairSnapshot({ ...options,
      env: { ...options.env, ATLAS_BUILD_CONNECTION: connection, ATLAS_BUILD_CONTROLLER: options.repo.root },
      execute: () => assert.fail('Invalid scope must not invoke Codex'),
    }), /valid managed runtime cache directories/);
  }
});

test('repair rejects a runtime runs junction redirected into protected controller state', async (t) => {
  const options = fixture(t);
  const controller = options.repo.root;
  const store = path.join(controller, '.cache', 'atlas-build');
  const runtime = path.join(controller, '.cache', 'atlas-runtime');
  const protectedState = path.join(runtime, 'local-provider-data');
  for (const directory of [store, protectedState]) fs.mkdirSync(directory, { recursive: true });
  fs.symlinkSync(protectedState, path.join(runtime, 'runs'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(repairSnapshot({ ...options,
    env: { ...options.env, ATLAS_BUILD_CONTROLLER: controller, ATLAS_BUILD_CONNECTION: JSON.stringify({ store }) },
    execute: () => assert.fail('Redirected cache must not invoke Codex'),
  }), /valid managed runtime cache directories/);
});

test('diagnostics preserve the trailing failure and mark bounded truncation', () => {
  const text = sanitizeRepairDiagnostics('x'.repeat(100_000) + '\nAssertionError: final failure');
  assert.ok(text.startsWith('[Earlier diagnostics truncated.]'));
  assert.ok(text.endsWith('AssertionError: final failure'));
  assert.ok(Buffer.byteLength(text) <= 32 * 1024);
});

test('repair process failure propagates once with a safe message and retained cause', async (t) => {
  const options = fixture(t);
  let called = 0;
  const processError = new Error('secret-bearing CLI error');
  await assert.rejects(repairSnapshot({ ...options, execute: async () => { called++; throw processError; } }), (error) => {
    assert.equal(error.cause, processError);
    assert.match(error.message, /Codex repair failed/);
    assert.equal(error.message.includes('secret-bearing'), false);
    return true;
  });
  assert.equal(called, 1);
  assert.equal(fs.existsSync(path.join(options.repo.snapshot, '.git', 'atlas-repair-request.txt')), false);
});

test('repair rejects the live source checkout before invoking Codex', async (t) => {
  const options = fixture(t);
  options.repo.root = options.repo.snapshot;
  await assert.rejects(repairSnapshot({ ...options, execute: () => assert.fail('Must not invoke Codex') }), /independent isolated checkout/);
});

test('explicit repair executable overrides the default resolver', async (t) => {
  const options = fixture(t);
  await repairSnapshot({ ...options, codexExecutable: 'explicit-codex.exe',
    execute: async (executable) => assert.equal(executable, 'explicit-codex.exe') });
});
