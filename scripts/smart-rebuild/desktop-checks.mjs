export const desktopPreparationChecks = ['lint', 'build:desktop:dev'];
export const desktopNativeChecks = ['prepare:media-tools', 'prepare:extension:stable', 'lint:rust', 'test:rust'];
export const desktopChecks = [...desktopPreparationChecks, 'test:unit', ...desktopNativeChecks];
const currentDesktopBranches = [
  ['build:desktop:dev', 'test:web'],
  ['prepare:media-tools', 'prepare:extension:stable', 'check', 'test:rust'],
];
const sourceOnlyBranches = [['check'], ['build:desktop:dev']];
const legacyDesktopBranches = [['test:unit'], desktopNativeChecks];
const validationOrder = [...desktopPreparationChecks, 'test:web', 'test:unit', ...desktopNativeChecks, 'check'];
export const desktopCheckLabels = {
  check: 'check source',
  lint: 'check code style', 'build:desktop:dev': 'build and verify renderer', 'test:unit': 'run frontend tests', 'test:web': 'run frontend tests',
  'prepare:media-tools': 'prepare bundled media tools', 'prepare:extension:stable': 'prepare bundled extension',
  'lint:rust': 'check Rust code', 'test:rust': 'run Rust tests',
};
export const frontendOnlyChecks = ['lint', 'build:desktop:dev', 'test:unit', 'test:web', 'prepare:media-tools', 'prepare:extension:stable', 'check'];

export function planDesktopChecks(scripts) {
  if (Object.hasOwn(scripts, 'test:web')) {
    const missing = currentDesktopBranches.flat().filter(check => typeof scripts[check] !== 'string' || !scripts[check].trim());
    if (missing.length) throw new Error(`Captured Desktop is missing required npm scripts: ${missing.join(', ')}.`);
    return { preparation: [], branches: currentDesktopBranches, sourceCheck: true, providerTests: true, rustTimings: false };
  }
  if (typeof scripts.check === 'string' && typeof scripts['build:desktop:dev'] === 'string'
    && !Object.hasOwn(scripts, 'test:unit') && !Object.hasOwn(scripts, 'test:rust')) {
    return { preparation: [], branches: sourceOnlyBranches, sourceCheck: true, providerTests: false, rustTimings: false };
  }
  return { preparation: desktopPreparationChecks, branches: legacyDesktopBranches,
    sourceCheck: false, providerTests: true, rustTimings: true };
}

export class DesktopChecksFailure extends Error {
  constructor(failures) {
    super('Desktop validation failed after all started checks finished.');
    this.failures = failures.sort((a, b) => validationOrder.indexOf(a.check) - validationOrder.indexOf(b.check));
  }
}

// Drain both branches before repair, publication, installation or scope cleanup.
export async function runDesktopCheckBranches(run, branches = legacyDesktopBranches) {
  let failed = false;
  const sequence = async checks => {
    for (const check of checks) {
      if (failed) return; // A failed attempt drains active work without launching later gates.
      try { await run(check); }
      catch (error) { failed = true; throw { check, error }; }
    }
  };
  const results = await Promise.allSettled(branches.map(sequence));
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length) throw new DesktopChecksFailure(failures);
}
