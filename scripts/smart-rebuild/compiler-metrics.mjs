import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const helpers = new Map();
async function loadHelper(environment) {
  const root = environment.ATLAS_BUILD_CONTROLLER;
  if (!root || !path.isAbsolute(root)) return null;
  const file = path.join(root, 'scripts', 'build-storage', 'compiler-diagnostics.mjs');
  if (!fs.existsSync(file)) return null; // Older Desktop controllers retain all gates.
  if (!helpers.has(file)) helpers.set(file, import(pathToFileURL(file).href).catch(() => null));
  return helpers.get(file);
}

// Statistics are optional, bounded aggregates. An old controller, unavailable
// service or reporting error must never change a check's result or start a server.
export async function observeCompilerCache(environment, action, record = () => {}, load = loadHelper) {
  let helper;
  try { helper = await load(environment); } catch { /* Older/unavailable diagnostics. */ }
  const read = async () => {
    try { return await helper?.readCompilerCacheSnapshot(environment); } catch { return undefined; }
  };
  const before = await read();
  try { return await action(); }
  finally {
    let metrics = { status: 'unavailable', reason: 'helper-unavailable' };
    try { if (helper) metrics = helper.compilerCacheDelta(before, await read()); } catch { /* Fixed unavailable result. */ }
    try { await record(metrics); } catch { /* Preserve the authoritative command outcome. */ }
  }
}
