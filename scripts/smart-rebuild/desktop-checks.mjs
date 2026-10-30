export const desktopPreparationChecks = ['lint', 'build:desktop:dev'];
export const desktopNativeChecks = ['prepare:media-tools', 'prepare:extension:stable', 'lint:rust', 'test:rust'];
export const desktopChecks = [...desktopPreparationChecks, 'test:unit', ...desktopNativeChecks];
export const desktopCheckLabels = {
  lint: 'check code style', 'build:desktop:dev': 'validate frontend', 'test:unit': 'run frontend tests',
  'prepare:media-tools': 'prepare bundled media tools', 'prepare:extension:stable': 'prepare bundled extension',
  'lint:rust': 'check Rust code', 'test:rust': 'run Rust tests',
};
export const frontendOnlyChecks = ['lint', 'build:desktop:dev', 'test:unit', 'prepare:media-tools', 'prepare:extension:stable', 'check'];

export class DesktopChecksFailure extends Error {
  constructor(failures) {
    super('Desktop validation failed after all started checks finished.');
    this.failures = failures.sort((a, b) => desktopChecks.indexOf(a.check) - desktopChecks.indexOf(b.check));
  }
}

// Renderer validation must finish before entry. Only the frontend test branch
// overlaps native preparation/checks; Cargo still has one sequential owner.
// Drain both branches before repair, publication, installation or scope cleanup.
export async function runDesktopCheckBranches(run) {
  let failed = false;
  const sequence = async checks => {
    for (const check of checks) {
      if (failed) return; // A failed attempt drains active work without launching later gates.
      try { await run(check); }
      catch (error) { failed = true; throw { check, error }; }
    }
  };
  const results = await Promise.allSettled([
    sequence(['test:unit']), sequence(desktopNativeChecks),
  ]);
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length) throw new DesktopChecksFailure(failures);
}
