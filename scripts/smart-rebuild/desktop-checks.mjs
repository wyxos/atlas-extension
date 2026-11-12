export const desktopPreparationChecks = ['lint', 'build:desktop:dev'];
export const desktopNativeChecks = ['prepare:media-tools', 'prepare:extension:stable', 'lint:rust', 'test:rust'];
export const desktopChecks = [...desktopPreparationChecks, 'test:unit', ...desktopNativeChecks];
export const desktopCheckLabels = {
  check: 'check source',
  lint: 'check code style', 'build:desktop:dev': 'build and verify renderer', 'test:unit': 'run frontend tests',
  'prepare:media-tools': 'prepare bundled media tools', 'prepare:extension:stable': 'prepare bundled extension',
  'lint:rust': 'check Rust code', 'test:rust': 'run Rust tests',
};
export const frontendOnlyChecks = ['lint', 'build:desktop:dev', 'test:unit', 'prepare:media-tools', 'prepare:extension:stable', 'check'];

export function usesSeparateDesktopChecks(scripts) {
  return typeof scripts?.check === 'string' && typeof scripts['build:desktop:dev'] === 'string'
    && !Object.hasOwn(scripts, 'test:unit') && !Object.hasOwn(scripts, 'test:rust');
}

export class DesktopChecksFailure extends Error {
  constructor(failures) {
    super('Desktop validation failed after all started checks finished.');
    this.failures = failures.sort((a, b) => desktopChecks.indexOf(a.check) - desktopChecks.indexOf(b.check));
  }
}

// Older captured revisions run their renderer validation before this group.
// Current revisions can overlap the renderer build with the source checks.
// Drain both branches before repair, publication, installation or scope cleanup.
export async function runDesktopCheckBranches(run, separate = false) {
  let failed = false;
  const sequence = async checks => {
    for (const check of checks) {
      if (failed) return; // A failed attempt drains active work without launching later gates.
      try { await run(check); }
      catch (error) { failed = true; throw { check, error }; }
    }
  };
  const branches = separate ? [['check'], ['build:desktop:dev']] : [['test:unit'], desktopNativeChecks];
  const results = await Promise.allSettled(branches.map(sequence));
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length) throw new DesktopChecksFailure(failures);
}
