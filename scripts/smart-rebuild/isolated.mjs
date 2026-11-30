import { command, CommandFailure, appendLogFile } from './command.mjs';
export { command, CommandFailure };
import { setInterval, clearInterval } from 'node:timers';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { artifactFingerprint, git, saveState, snapshot } from './repository.mjs';
import { verifyInstalledExecutable } from './installed-executable.mjs';
import { createTerminal } from './terminal.mjs';
import { prepareProviderTestSnapshots } from './provider-test-snapshots.mjs';
import { runCapturedSnapshots } from './captured-snapshots.mjs';
import { repairSnapshot, sanitizeRepairDiagnostics } from './repair.mjs';
import { publishRepair } from './repair-publication.mjs';
import { captureRepairContract, assertRepairContract, canRepairFailure, cargoWorkspaceManifests, fixtureNetworkFailure, fixtureStorageFailure } from './repair-policy.mjs';
import { buildPlan } from './build-plan.mjs';
import { updateTimings } from './timings.mjs';
import { readRustTestTimings } from './rust-test-timings.mjs';
import { clearInstallerTimingReports, readInstallerTimings, readInstalledReopenTiming } from './installer-timings.mjs';
import { desktopCheckLabels, frontendOnlyChecks, DesktopChecksFailure, runDesktopCheckBranches, planDesktopChecks } from './desktop-checks.mjs';
import { observeCompilerCache } from './compiler-metrics.mjs';
import { commitHookValidation } from './commit-validation.mjs';
import { catalogBuildDirectory, catalogCheckpoint, publishPendingCatalog } from './catalog-publication.mjs';

export function removeWorkspace(parent, directory) {
  const base = fs.realpathSync(parent);
  if (path.dirname(path.resolve(directory)) !== path.resolve(base)
    || !path.basename(directory).startsWith('run-')
    || fs.lstatSync(directory).isSymbolicLink()
    || path.dirname(fs.realpathSync(directory)) !== base) {
    throw new Error('Refusing cleanup outside the build workspace directory.');
  }
  // Node removes junctions themselves without following their targets.
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
}

export function recoverPublication(destination) {
  const backup = `${destination}.atlas-previous`;
  const staging = `${destination}.atlas-next`;
  if (fs.existsSync(backup)) {
    if (!fs.existsSync(destination)) fs.renameSync(backup, destination);
    else fs.rmSync(backup, { recursive: true, force: true });
  }
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
}

export function publishExtension(source, destination) {
  if (!fs.existsSync(path.join(source, 'manifest.json'))) throw new Error('Extension build is missing its manifest.');
  recoverPublication(destination);
  const staging = `${destination}.atlas-next`;
  const backup = `${destination}.atlas-previous`;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, staging, { recursive: true });
  if (artifactFingerprint(source) !== artifactFingerprint(staging)) throw new Error('Extension copy verification failed.');
  if (fs.existsSync(destination)) fs.renameSync(destination, backup);
  try { fs.renameSync(staging, destination); } catch (error) {
    if (fs.existsSync(backup)) fs.renameSync(backup, destination);
    throw error;
  }
  recoverPublication(destination);
}

export async function loadBuildController(repository) {
  const module = path.join(repository, 'scripts', 'build-storage', 'update-scope.mjs');
  try {
    const controller = await import(pathToFileURL(module).href);
    if (typeof controller.openUpdateScope !== 'function') throw new Error('The managed update scope is missing.');
    return controller;
  } catch (error) {
    throw new Error('The Desktop build-storage controller could not load. Finish integrating the managed build-storage changes into Desktop before updating.', { cause: error });
  }
}

export async function openBuildScope(repository, workspace, options) {
  return (await loadBuildController(repository)).openUpdateScope(repository, workspace, options);
}

export function isolatedBuildEnvironment(scopeEnvironment, workspace, inherited = process.env) {
  // A nested updater (including its repository fixtures) must never borrow its
  // caller's log, native ownership, compiler target or runtime identity. Only
  // the selected scope can supply these; ordinary user/tool configuration stays.
  const owned = new Set(['ATLAS_CHECKOUT_INFO', 'ATLAS_ARTIFACT_DIR', 'ATLAS_RUN_ID',
    'CARGO_TARGET_DIR', 'CARGO_INCREMENTAL', 'RUSTC_WRAPPER', 'ATLAS_INSTALLER_TIMING_DIRECTORY', 'ATLAS_INSTALLER_BUILD_TIMINGS']);
  const environment = Object.fromEntries(Object.entries(inherited).filter(([key]) => {
    const name = key.toUpperCase();
    return !/^(ATLAS_BUILD_|ATLAS_RUNTIME_|ATLAS_COMMAND_|SCCACHE_)/.test(name) && !owned.has(name);
  }));
  // Proxy selection is user configuration, not ownership. Windows env keys can
  // retain mixed casing, so normalize this exception before applying the scope.
  const proxy = 'ATLAS_BUILD_PROXY_URL';
  for (const [key, value] of Object.entries(inherited)) {
    if (key.toUpperCase() === proxy) environment[proxy] = value;
  }
  for (const [key, value] of Object.entries(scopeEnvironment ?? {})) {
    environment[key.toUpperCase() === proxy ? proxy : key] = value;
  }
  return { ...environment, EXTENSION_SOURCE: path.join(workspace, 'extension') };
}

export async function runIsolatedUpdate({ repos, stateDirectory, dryRun = false,
  log, execute = command, buildOverride, scopeFactory = openBuildScope,
  repair = repairSnapshot, publishRepaired = publishRepair, maxRepairAttempts = 2, catalogHost, publishCatalog }) {
  if (!Number.isInteger(maxRepairAttempts) || maxRepairAttempts < 0 || maxRepairAttempts > 3) {
    throw new Error('Repair attempts must be between zero and three.');
  }
  if (process.env.ATLAS_UPDATER_REPAIR_ACTIVE === '1') throw new Error('An automatic repair cannot start another Atlas update.');
  const display = createTerminal({ log });
  log = display.line;
  const statePath = path.join(stateDirectory, 'isolated-state.json');
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { schema: 1, repos: {} };
  if (state.schema !== 1 || !state.repos) throw new Error('Unknown isolated build state format.');
  // Capture both refs before building; never inspect or modify the live index.
  const plans = repos.map((repo) => {
    // The entry point supplies reviewed/versioned commits. Never recapture main
    // after review: ongoing commits belong to the next update.
    const head = git(repo.root, ['rev-parse', '--verify', `${repo.head ?? 'refs/heads/main'}^{commit}`]);
    const key = path.resolve(repo.root).toLowerCase();
    if (!dryRun && repo.kind === 'extension') recoverPublication(repo.artifact);
    return { ...repo, head, key, ...buildPlan(repo, head, state.repos[key]) };
  });
  log('\nATLAS UPDATE', 'blue');
  for (const repo of plans) log(`${repo.name}: ${repo.needed ? 'pending'
    : repo.documentationOnly ? 'documentation only; installed output verified' : 'up to date'} · main ${repo.head.slice(0, 8)}`, repo.needed ? 'yellow' : 'green');
  if (dryRun) { log('Inspection complete. No source, versions, builds or installations changed.'); return plans; }
  const extension = plans.find(repo => repo.kind === 'extension');
  const publishCatalogCheckpoint = () => publishPendingCatalog({ repo: extension,
    host: catalogHost, state, statePath, publish: publishCatalog, log });
  await publishCatalogCheckpoint();
  if (!plans.some((repo) => repo.needed)) { log('Complete. Nothing outstanding.'); return plans; }
  const desktop = plans.find((repo) => repo.kind === 'desktop' && repo.needed);
  const desktopValidation = desktop && planDesktopChecks(
    JSON.parse(git(desktop.root, ['show', `${desktop.head}:package.json`])).scripts ?? {});
  let hookValidation = null;
  if (desktopValidation?.sourceCheck) {
    try { hookValidation = await commitHookValidation(desktop); }
    catch (error) { log(`Desktop: could not read the commit-hook validation receipt (${error.message}).`, 'dim'); }
  }
  fs.mkdirSync(stateDirectory, { recursive: true });
  const workspaceParent = path.join(stateDirectory, 'workspaces');
  fs.mkdirSync(workspaceParent, { recursive: true });
  // Only the storage manager can prove that an abandoned workspace has no users.
  const controlWorkspace = fs.mkdtempSync(path.join(fs.realpathSync(workspaceParent), 'run-'));
  let workspace = controlWorkspace;
  let scope;
  try { scope = await scopeFactory(repos.find(repo => repo.kind === 'desktop').root, controlWorkspace,
    { rust: !!desktop, stableSnapshots: true });
    workspace = scope.workspace ?? controlWorkspace; }
  catch (error) {
    if (fs.existsSync(controlWorkspace)) removeWorkspace(workspaceParent, controlWorkspace);
    throw error;
  }
  const environment = isolatedBuildEnvironment(scope.environment, workspace);
  const logFile = environment.ATLAS_BUILD_LOG || path.join(stateDirectory, 'build-latest.log');
  const timingFile = path.join(path.dirname(logFile), 'updater-timings.json');
  const timings = updateTimings(timingFile, plans.map(({ kind, head, tree, needed }) => ({ kind, head, tree, needed })));
  fs.writeFileSync(logFile, plans.map((repo) => `${repo.name}: main ${repo.head}`).join('\n') + '\n');
  const steps = [];
  const installerDirectory = environment.ATLAS_ARTIFACT_DIR || path.dirname(logFile);
  const reopenTimingFile = environment.ATLAS_BUILD_REOPEN_REQUEST
    ? path.join(path.dirname(environment.ATLAS_BUILD_REOPEN_REQUEST), 'installer-reopen-timings.json') : undefined;
  let installerAttempted = false, installerFresh = false;
  const run = (name, args, cwd, options = {}) => execute(name, args, { cwd, env: environment, logFile,
    status: (message) => display.status(message.replace(/^Desktop: /, '')), ...options });
  const runFrontend = (name, args, cwd) => run(name, args, cwd, { frontendOnly: true });
  let rustAttempt = 0;
  const npm = async (script, repo, recordRustTiming, recordCompiler) => {
    const desktopSourceCheck = repo.kind === 'desktop' && script === 'check';
    // A cold checkout otherwise launches a jsdom worker for nearly every CPU;
    // module transforms contend and short router tests time out before running.
    const reportFile = script === 'test:rust' && desktopValidation.rustTimings ? path.join(path.dirname(logFile),
      `rust-test-timings${++rustAttempt === 1 ? '' : '-' + rustAttempt}.json`) : undefined;
    let fresh = true;
    if (reportFile) {
      try { fs.unlinkSync(reportFile); } catch (error) { fresh = error.code === 'ENOENT'; }
    }
    const testReport = reportFile?.replaceAll("'", "''");
    const options = ['test:unit', 'test:web'].includes(script) ? ' -- --maxWorkers=4'
      : reportFile ? ` -- '--timings=${testReport}'` : '';
    const started = performance.now();
    const action = () => run('pwsh.exe', ['-NoProfile', '-Command', `& npm.cmd run ${script}${options}; exit $LASTEXITCODE`], repo.snapshot,
      { frontendOnly: !desktopSourceCheck && frontendOnlyChecks.includes(script) });
    try { return await (desktopSourceCheck || ['lint:rust', 'test:rust'].includes(script)
      ? observeCompilerCache(environment, action, recordCompiler) : action()); }
    finally {
      if (reportFile) recordRustTiming?.(fresh ? readRustTestTimings(reportFile,
        { elapsedMs: performance.now() - started }) : { status: 'unavailable' });
    }
  };
  const installDependencies = async (repo) => {
    const install = fs.existsSync(path.join(repo.snapshot, 'package-lock.json')) ? 'ci' : 'install';
    if (install === 'install') {
      appendLogFile(logFile, `${repo.name}: resolving dependencies (no committed lockfile)\n`);
      display.status('resolving dependencies');
    }
    // Unlocked resolution must revalidate metadata: stale cached package lists
    // can disagree about versions that are already available in the registry.
    const cacheMode = install === 'ci' ? '--prefer-offline' : '--prefer-online';
    await runFrontend('pwsh.exe', ['-NoProfile', '-Command', `& npm.cmd ${install} --no-audit --no-fund ${cacheMode}; exit $LASTEXITCODE`], repo.snapshot);
  };
  const saveRepair = async (repo) => {
    if (!repo.pendingRepair) return;
    if (snapshot(repo.snapshot).tree !== repo.pendingRepair) throw new Error('Repair changed while checks were running.');
    const published = await publishRepaired({ repo, stateDirectory, logFile, expectedTree: repo.pendingRepair });
    repo.head = published.head;
    repo.tree = published.tree;
    repo.pendingRepair = undefined;
    repo.contract = captureRepairContract(repo);
    log(`  Saved verified ${repo.name} repair · ${repo.head.slice(0, 8)}`, 'green');
  };
  // Desktop always bundles the captured Extension revision, even when AE is skipped.
  const snapshots = plans.filter((repo) => repo.needed || repo.kind === 'extension');
  for (const repo of snapshots) {
    repo.snapshot = path.join(workspace, repo.kind);
    steps.push({ title: `${repo.name}: copy committed main`, action: async () => {
      await runCapturedSnapshots([{ id: repo.kind, source: repo.root, snapshot: repo.snapshot, head: repo.head }], workspace, runFrontend);
    } });
  }
  if (desktop) steps.push({ title: 'Desktop: check bundled yt-dlp release', action: async () => {
    const checker = 'scripts/ytdlp-release.mjs';
    if (!fs.existsSync(path.join(desktop.snapshot, checker))) {
      // Older captured revisions predate the release gate. Keep their existing
      // packaging behavior rather than running a newer checker against old pins.
      log('Desktop: captured revision predates the yt-dlp release check.', 'dim');
      return;
    }
    // The checker uses only Node built-ins, so reject stale pins or unavailable
    // release metadata before npm installs, provider setup or long test suites.
    // Packaging checks again in case upstream changes during the build.
    await runFrontend(process.execPath, [checker, '--check'], desktop.snapshot);
  } });
  for (const repo of snapshots) {
    steps.push({ title: `${repo.name}: install dependencies`, action: async () => {
      await installDependencies(repo);
      repo.contract = captureRepairContract(repo);
      if (repo.kind === 'desktop') {
        fs.mkdirSync(environment.CARGO_TARGET_DIR, { recursive: true });
      }
    } });
  }
  if (desktopValidation?.providerTests && !hookValidation) steps.push({ title: 'Desktop: prepare provider test snapshots', action: async () => {
    const sources = await prepareProviderTestSnapshots({ desktop, workspace, run: runFrontend, env: environment });
    if (sources) environment.ATLAS_TEST_PROVIDER_SOURCES = JSON.stringify(sources);
  } });
  for (const repo of plans.filter((item) => item.needed)) {
    const checks = repo.kind === 'desktop' ? (hookValidation ? [] : desktopValidation.preparation) : ['check'];
    const labels = { ...desktopCheckLabels, check: 'validate' };
    repo.checkStart = steps.length;
    repo.repairAttempts = 0;
    if (repo.kind === 'desktop' && !hookValidation) steps.push({ title: 'Desktop: format Rust source', repo, repairable: true, action: async () => {
      const formatter = 'scripts/format-rust.mjs';
      if (!fs.existsSync(path.join(repo.snapshot, formatter))) return;
      const before = snapshot(repo.snapshot);
      await runFrontend(process.execPath, [formatter], repo.snapshot);
      const after = snapshot(repo.snapshot);
      if (after.head !== before.head || after.index !== before.index) {
        throw new Error('Rust formatter changed Git history or staging.');
      }
      if (after.tree === before.tree) return;
      assertRepairContract(repo, repo.contract);
      repo.pendingRepair = after.tree === repo.tree ? undefined : after.tree;
      log('Desktop: repaired Rust formatting in the captured checkout', 'blue');
    } });
    for (const check of checks) {
      const step = { title: `${repo.name}: ${labels[check]}`, repo,
      repairable: !check.startsWith('prepare:'), action: async () => {
        step.rustTests = undefined;
        await npm(check, repo, timing => { step.rustTests = timing; });
      } };
      steps.push(step);
    }
    if (repo.kind === 'desktop' && hookValidation) {
      // The installer build still prepares resources and builds the renderer.
      steps.push({ title: 'Desktop: reuse commit-hook validation', repo, action: () => {
        repo.validatedTree = hookValidation.tree;
        log(`  The commit hook validated ${hookValidation.tree.slice(0, 8)}; skipping the source check and tests.`, 'green');
      } });
    } else if (repo.kind === 'desktop') {
      const step = { title: 'Desktop: run frontend and native checks', repo, validationGroup: true, repairable: true,
        action: async () => {
          step.rustTests = undefined;
          repo.validatedTree = undefined;
          const sourceTree = desktopValidation.sourceCheck ? snapshot(repo.snapshot).tree : undefined;
          await runDesktopCheckBranches(async check => {
            const title = `${repo.name}: ${labels[check]}`;
            const started = performance.now();
            let compilerCache;
            log(title, 'blue');
            await timings.stage(title, () => npm(check, repo, value => { step.rustTests = value; }, value => { compilerCache = value; }),
              () => ({ ...(check === 'test:rust' ? { rustTests: step.rustTests } : {}), compilerCache }));
            log(`  OK  ${labels[check]} (${Math.round((performance.now() - started) / 1000)}s)`, 'green');
          }, desktopValidation.branches);
          await saveRepair(repo);
          repo.validatedTree = sourceTree;
        } };
      steps.push(step);
    }
    steps.push({ title: repo.kind === 'desktop' ? 'Desktop: build installer, install and reopen' : 'Extension: build',
      repo, installerStep: repo.kind === 'desktop', repairable: repo.kind === 'extension' && !buildOverride, action: async () => {
      if (buildOverride) {
        await buildOverride(repo, plans);
        if (repo.kind === 'extension') await saveRepair(repo);
        return;
      }
      const script = repo.kind === 'desktop' ? 'rebuild-and-run-installer.ps1' : 'rebuild-unpacked-extension.ps1';
      // The installer is a launcher/controller. Its build inputs and npm cwd
      // are explicitly the captured checkout, never the live source tree.
      const scriptRoot = repo.kind === 'desktop' ? repo.root : repo.snapshot;
      const parameters = repo.kind === 'desktop' ? ['-RepositoryRoot', repo.snapshot] : [];
      const validatedSource = repo.kind === 'desktop' && repo.validatedTree
        && git(repo.snapshot, ['rev-parse', 'HEAD^{tree}']) === repo.validatedTree
        ? JSON.stringify({ checkout: fs.realpathSync.native(repo.snapshot), head: repo.head }) : undefined;
      await run('pwsh.exe', ['-NoProfile', '-File', path.join(scriptRoot, 'scripts', script), ...parameters], repo.snapshot,
        repo.kind === 'desktop' ? { env: { ...environment, ATLAS_INSTALLER_TIMING_DIRECTORY: installerDirectory,
          ...(validatedSource ? { ATLAS_BUILD_VALIDATED_SOURCE: validatedSource } : {}) } } : { frontendOnly: true });
      if (repo.kind === 'extension') await saveRepair(repo);
      if (repo.kind === 'desktop') {
        const receipt = environment.ATLAS_BUILD_REOPEN_REQUEST;
        if (!receipt || !fs.existsSync(receipt) ||
          fs.realpathSync(JSON.parse(fs.readFileSync(receipt, 'utf8')).executable) !== fs.realpathSync(repo.artifact)) {
          throw new Error('Installer did not publish a verified completion receipt.');
        }
        verifyInstalledExecutable(path.join(environment.CARGO_TARGET_DIR, 'release', 'atlas-desktop.exe'), repo.artifact);
      }
    } });
    steps.push({ title: `${repo.name}: ${repo.kind === 'extension' ? 'publish and verify' : 'verify installation'}`, action: () => {
      if (repo.kind === 'extension') publishExtension(path.join(repo.snapshot, 'dist', 'atlas-extension-stable-validation'), repo.artifact);
      const fingerprint = artifactFingerprint(repo.artifact);
      if (!fingerprint) throw new Error('Expected output is missing.');
      const catalog = catalogCheckpoint(repo, state.repos[repo.key]?.catalog, catalogHost);
      if (catalog?.pending) {
        const pending = catalogBuildDirectory(statePath);
        publishExtension(repo.artifact, pending);
        if (artifactFingerprint(pending) !== fingerprint) throw new Error('The Extension changed while staging catalog publication.');
      }
      state.repos[repo.key] = { head: repo.head, tree: repo.tree, artifact: fingerprint, catalog };
      saveState(statePath, state);
    } });
  }
  let completed = 0;
  let failure;
  try {
    while (completed < steps.length) {
      const step = steps[completed];
      display.start(step.title, completed, steps.length);
      appendLogFile(logFile, `\nStep ${completed + 1}/${steps.length}: ${step.title}\n`);
      const timer = setInterval(display.tick, 1000);
      try {
        const action = async () => {
          const started = performance.now();
          if (step.installerStep) {
            installerAttempted = true;
            installerFresh = clearInstallerTimingReports(installerDirectory, reopenTimingFile);
          }
          try { return await (step.installerStep
            ? observeCompilerCache(environment, step.action, value => { step.compilerCache = value; }) : step.action()); }
          finally {
            if (step.installerStep) step.installer = installerFresh ? readInstallerTimings(installerDirectory,
              { elapsedMs: performance.now() - started }) : { status: 'unavailable' };
          }
        };
        if (step.validationGroup) await action();
        else await timings.stage(step.title, action, () => ({ rustTests: step.rustTests, installer: step.installer, compilerCache: step.compilerCache }));
      } catch (caught) {
        let error = caught;
        const failures = error instanceof DesktopChecksFailure ? error.failures : undefined;
        const blocker = failures?.find(({ check, error }) => check.startsWith('prepare:')
          || !(error instanceof CommandFailure) || !canRepairFailure(error));
        const selected = blocker ?? failures?.[0];
        const failureTitle = selected ? `${step.repo.name}: ${desktopCheckLabels[selected.check]}` : step.title;
        if (selected) error = selected.error;
        display.fail();
        if (step.rustTests) display.rustTests(step.rustTests);
        if (step.installer) display.installer(step.installer);
        const repo = step.repo;
        // Only completed development/code commands are candidates. Spawn errors,
        // cancellation, dependency installation and installation/publication
        // failures cannot be fixed by rewriting application source.
        if (step.repairable && !blocker && error instanceof CommandFailure && canRepairFailure(error)
          && repo.repairAttempts < maxRepairAttempts) {
          let previousAttempt;
          do {
            repo.repairAttempts++;
            log(`${repo.name}: starting Codex repair ${repo.repairAttempts}/${maxRepairAttempts}`, 'yellow');
            const before = snapshot(repo.snapshot);
            const repairLog = path.join(path.dirname(logFile), `repair-${repo.kind}-${repo.repairAttempts}.log`);
            const repairFailures = failures?.length > 1 ? failures.map(({ check, error }) => ({
              ...error, step: `${repo.name}: ${desktopCheckLabels[check]}`,
            })) : undefined;
            const result = await repair({ repo, failure: { ...error, step: failureTitle, failures: repairFailures, previousAttempt }, execute,
              env: { ...environment, ATLAS_UPDATER_REPAIR_ACTIVE: '1' }, logFile: repairLog,
              status: (message) => log(message, 'blue') });
            const after = snapshot(repo.snapshot);
            const patchFile = path.join(path.dirname(logFile), `repair-${repo.kind}-${repo.repairAttempts}.patch`);
            fs.writeFileSync(patchFile, git(repo.snapshot, ['diff', '--binary', '--full-index', before.head, after.tree]));
            if (after.head !== before.head || after.index !== before.index) throw new Error('Codex changed Git history or staging during repair.', { cause: caught });
            if (after.tree !== before.tree) break;
            if (repo.repairAttempts >= maxRepairAttempts) throw new Error(`Codex made no source changes after ${repo.repairAttempts} attempts. See ${repairLog}`, { cause: caught });
            previousAttempt = sanitizeRepairDiagnostics(result?.messageFile && fs.existsSync(result.messageFile)
              ? fs.readFileSync(result.messageFile, 'utf8') : 'The previous repair returned no source changes.',
            { env: environment, limit: 4096 });
            log(`${repo.name}: Codex returned no edits; retrying within the repair limit`, 'yellow');
          } while (repo.repairAttempts < maxRepairAttempts);
          const dependenciesChanged = assertRepairContract(repo, repo.contract);
          if (dependenciesChanged.npm) await installDependencies(repo);
          if (dependenciesChanged.cargo) {
            // Shared path dependencies can belong to multiple independent
            // workspaces. Resolve every graph before binding checks to its tree,
            // retaining locked versions of unrelated registry dependencies.
            const manifests = await cargoWorkspaceManifests(repo, manifest => run('cargo',
              ['locate-project', '--workspace', '--message-format', 'json', '--manifest-path', manifest],
              repo.snapshot, { captureStdout: true }));
            for (const manifest of manifests) {
              await run('cargo', ['update', '--workspace', '--manifest-path', manifest], repo.snapshot);
            }
          }
          assertRepairContract(repo, repo.contract);
          repo.pendingRepair = snapshot(repo.snapshot).tree;
          log(`${repo.name}: rerunning all repository checks after repair`, 'blue');
          completed = repo.checkStart;
          continue;
        }
        const detail = fixtureNetworkFailure(error)
          ? 'Synthetic model fixture download failed after retries. Check the configured build network and retry.'
          : fixtureStorageFailure(error) ? 'Synthetic model fixture storage is unavailable. Check storage capacity and access, then retry.' : error.message;
        throw new Error(`${failureTitle}: ${detail}`, { cause: caught });
      } finally { clearInterval(timer); }
      completed++;
      display.done();
      if (step.rustTests) display.rustTests(step.rustTests);
      if (step.installer) display.installer(step.installer);
    }
  } catch (error) { failure = error; }
  finally {
    log('\nCleaning temporary workspaces…', 'dim');
    // Managed cleanup checks native leases and defers while child pins survive.
    // Closing the scope can release a target before its snapshot is reclaimed;
    // direct deletion could remove a pinned source or a subsequent owner's tree.
    let scopeClosed = false;
    let installedReopen;
    try { await timings.stage('cleanup', async () => {
      try { await scope.close(); scopeClosed = true; }
      finally {
        if (installerAttempted && reopenTimingFile) installedReopen = installerFresh
          ? readInstalledReopenTiming(reopenTimingFile) : { status: 'unavailable' };
      }
    }, () => ({ installedReopen })); }
    catch (error) { failure ??= error; }
    if (installedReopen) display.installedReopen(installedReopen);
    // Older Desktop controllers identify their managed parent scope through the
    // inherited environment rather than the explicit workspace ownership flag.
    const managedWorkspaces = scope.managedWorkspaces === true
      || Boolean(scope.environment?.ATLAS_BUILD_CONNECTION && scope.environment?.ATLAS_BUILD_PARENT_SCOPE);
    try {
      if (scopeClosed && !managedWorkspaces) {
        for (const directory of new Set([workspace, controlWorkspace])) {
          if (fs.existsSync(directory)) removeWorkspace(workspaceParent, directory);
        }
      }
    } catch (error) {
      log('Cleanup pending for temporary workspaces.');
      failure ??= error;
    }
    if (failure) {
      appendLogFile(logFile, `\nStopped: ${failure.message}\nOutstanding: ${steps.slice(completed).map((step) => step.title).join('; ') || 'cleanup'}\n`);
      timings.finish('failed');
    }
  }
  if (failure) {
    log(`Outstanding: ${steps.length - completed} build steps${completed === steps.length ? '; cleanup needs attention' : '. Rerun to retry; completed repositories will be skipped.'}`, 'yellow');
    log(`Details: ${logFile}`);
    throw failure;
  }
  if (state.repos[extension?.key]?.catalog?.pending) {
    try { await timings.stage('Extension: publish to catalog', publishCatalogCheckpoint); }
    catch (error) {
      appendLogFile(logFile, `\nStopped: ${error.message}\n`);
      log(`Details: ${logFile}`);
      timings.finish('failed');
      throw error;
    }
  }
  timings.finish('passed');
  log(`Complete: ${completed}/${steps.length} steps. Temporary workspaces removed.`, 'green');
  log(`Details: ${logFile}`, 'dim');
  log(`Timings: ${timingFile}`, 'dim');
  if (plans.some((repo) => repo.kind === 'extension' && repo.needed)) {
    log('Outstanding: reload unpacked Atlas Extension copies in the browser.', 'yellow');
  }
  else log('Nothing outstanding.');
  return plans;
}
