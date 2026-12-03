import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
