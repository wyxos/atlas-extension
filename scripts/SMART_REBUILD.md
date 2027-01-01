# Update Atlas Desktop and Extension

## Dev and production extensions

Use the **Rebuild Atlas Extension** shortcut on the Windows desktop to compile the current
extension source for both channels. It runs `scripts/rebuild-dev-extension.ps1` with
explicit channel selection and verifies each build's channel marker:

- Dev (`--channel dev`): `D:\code\wyxos\js\atlas-extension\dist\atlas-extension-v0.1.0`.
- Production (`--channel stable`): `D:\code\wyxos\js\atlas-extension\dist\atlas-extension-stable-validation`.

Reload each Atlas extension in the browser extensions page after building. This
compile-only launcher does not bump versions, commit source changes, or rebuild Desktop.

## Desktop launcher completion

The **Atlas Desktop Dev**, **Rebuild Atlas Extension**, and **Update Atlas (Desktop + Extension)**
desktop shortcuts run their scripts through `scripts/run-desktop-script.ps1`. When the
script finishes or fails, the window shows **Press Enter to exit** and closes after Enter.
The wrapper preserves the script's exit code. Shortcuts must omit `-NoExit`, which would
leave an interactive shell open afterward. Calling the underlying scripts directly remains
suitable for unattended workflows.

## Isolated update workflow

Use **Update Atlas (Desktop + Extension)**. It launches `scripts/rebuild-atlas.ps1`.
The repositories must remain siblings named `atlas-extension` and `atlas-desktop`.
PowerShell 7, Git, Node/npm, Desktop build tools and a signed-in Codex or Cursor
Agent CLI are required. Codex reviews committed changes for versioning first.
Reviews use the CLI bundled with the Codex desktop app, so they follow its updates
and model settings; a global npm `@openai/codex` CLI is the fallback, and
`CODEX_EXECUTABLE` overrides both. Any Codex failure retries through Cursor.

The launcher first loads Desktop's managed build-storage controller, including in
dry-run mode. A missing or incompatible controller stops before commit prompts,
update state or build workspaces are created. Integrate the controller changes into
Desktop before rerunning the updater.

1. Finish source commits first. Dirty main checkouts offer Commit via Codex, Skip (default), or
   Cancel. Skip excludes staged, unstaged and untracked edits. Commit asks Codex
   for a message based on an immutable diff, verifies no edits/staging changed,
   and commits exactly that snapshot. Versioning is a separate step afterward.
   The main checkout is found even when the launcher runs from another branch.
   When Desktop needs rebuilding, check its bundled yt-dlp pin before version
   review. If stale, download the official stable executable in a disposable
   checkout, verify its checksum and executable header, and probe its version and
   help command. Save only the verified manifest change as a local main commit;
   unrelated edits and staging remain intact. Verification failures stop before
   tests or builds. Pin conflicts or concurrent main changes stop publication.
   A saved journal recovers interrupted pin publication before dirty-file handling.
   Normal version review then includes the pin commit in the captured build source.
2. Capture both local `main` commits. For each repository with unreviewed source
   changes, ask Codex whether a version bump is needed: none, patch, minor or major.
   Changes limited to safe prose files keep the current version without a CLI review:
   root `README.md`, Markdown under `docs/`, `scripts/SMART_REBUILD.md`, and
   `scripts/smart-rebuild/README.md`. Compare against the last completed review at
   the current version, or the version declaration if no such review exists, so
   older unreviewed code is still reviewed. Executable files, symlinks, renamed
   runtime assets and unknown paths keep the normal review and checks.
   If Codex fails or has no quota, the same review is retried through the signed-in
   Cursor Agent CLI. The evidence covers committed changes since its latest version
   commit, including changes built previously without a bump. A refused or invalid
   review stops the run. When needed, create one more local commit containing only
   that repository's version updates. No tags, merges, stashes or branch switches
   are performed, and nothing is pushed before the release succeeds. Save the
   decision and use these exact reviewed/versioned commits for the build.
3. Skip repositories whose committed source tree and published output fingerprint
   match the last successful isolated build. Also skip checks, builds and installation
   when only the safe prose files above changed and that output fingerprint still
   matches. Compare cumulative changes against the actual last successful build;
   a skipped documentation update never records a new build receipt. Missing or
   altered output is rebuilt, including after documentation-only changes. First
   builds and mixed code/documentation changes keep all checks.
4. Fetch each captured commit into a temporary independent Git repository under
   `%LOCALAPPDATA%\AtlasBuild\workspaces`. When Desktop needs rebuilding, check
   the captured yt-dlp pin against the latest official stable release before
   installing dependencies, preparing provider fixtures or running tests. A stale
   pin or unavailable release service stops the update at this step. Source
   preparation normally refreshes stale pins before version review; this second
   check guards the captured source against a newer upstream release. Packaging
   checks again in case upstream changes during the build. Older captured Desktop
   revisions without the checker retain their existing packaging behavior.
   Dry runs, up-to-date Desktop and Extension-only updates skip this check.
   Each build uses its own dependencies
   installed with `npm ci` when a committed lockfile exists, otherwise `npm install`
   inside the temporary checkout. Both repositories commit their lockfiles. Ignored local `.env`
   files and local dependency links are not copied. Desktop updates use the storage
   manager's leased snapshot location, allowing the compiler cache to recognize
   source paths across runs. Locally the cache serves only downloaded crates;
   Cargo skips unchanged workspace crates itself. A target recreated after eviction
   keeps the same path, so the cache still serves that cold rebuild's downloaded
   crates. Updater
   Rust commands use half the logical processors at below-normal priority. The
   Desktop snapshot location is kept between runs: each run refreshes it to its
   captured commits with Git, discarding earlier edits, untracked files and ignored
   output, so unchanged files keep their times and Cargo reuses unchanged crates.
   The storage manager removes kept snapshots only when their drive runs short of
   free space. Cleanup waits for native leases to end; closing the updater scope can
   leave snapshots protected by surviving child processes for later managed recovery.
5. Run validation in the captured checkouts. Current Desktop revisions run
   `npm run check`, `npm run build:desktop:dev`, `npm run test:web`, and
   `npm run test:rust` before building the NSIS installer. The updater checks
   these script declarations and the required asset preparation scripts before
   creating a build scope. A missing npm script stops the update without
   starting automatic source repair. Older captured revisions retain their
   original validation commands. Desktop's pre-commit hook saves a validation
   receipt for the exact tree it validated, with the Node and rustc versions it
   used. A full hook run (check, frontend and Rust tests) earns a receipt on its
   own. A hook that runs only the suites the staged files affect earns one only
   when the parent commit's tree already has a receipt, so a chain of targeted
   commits on a fully validated commit stays receipted. Tooling, dependency,
   unmapped or unreadable paths always force the full hook run.
   The updater then decides per captured commit:
   - The commit has a receipt, or is an updater version commit whose parent has
     one: skip the format, check and test steps.
   - Otherwise Desktop's `validation-basis.mjs` finds the newest first-parent
     ancestor with a receipt (within 200 commits) and plans the suites for every
     file changed since, ignoring updater version commits. When that plan is
     not a full run, the updater runs only those suites. A source repair during
     the update, or a live Desktop checkout whose planner differs from the
     captured commit, falls back to every check.
   - Otherwise it runs every check.
   The installer build still prepares resources and builds the renderer. After
   validation passes, the updater saves a receipt for the validated tree when
   the captured checkout uses the same toolchain, so commits made after a
   release keep extending receipts. A dry run prints the decision. Desktop receives frozen provider test sources
   when required, and `EXTENSION_SOURCE` points to the captured Extension
   snapshot. Build Extension stable output and install Desktop through the
   existing graceful shutdown and silent install flow.
   When both repositories need rebuilding and Desktop's installer script has the
   install gate, the Extension checks, build and publication run alongside
   Desktop's checks and installer build. Desktop bundles the captured Extension,
   so after building, the installer waits on a named pipe (`ATLAS_INSTALL_GATE`)
   before closing Atlas. The updater answers `install` only when every Extension
   step passed; otherwise the installer stops without installing. A repairable
   Extension failure is not repaired alongside the build: once Desktop stops, the
   updater reruns the failed Extension step with the normal repair and recheck,
   then rebuilds and installs Desktop from the repaired Extension. Older installer
   scripts without the gate keep the sequential order.
6. Publish Extension to the existing `dist\atlas-extension-stable-validation`
   directory only after a successful build and verified copy. Sibling staging and
   backup directories recover an interrupted replacement. An Extension-only change
   allocates no Desktop Rust target.
7. Record each successful repository independently. Remove temporary checkouts and
   dependencies on success or failure. Desktop's build-storage manager leases the
   updater target and shared compiler cache. Inactive resources are removed only
   when their drive runs short of free space; there is no size budget or age
   limit. Active scopes protect snapshots and cache resources.
8. When `ATLAS_EXTENSION_CATALOG_SSH` is configured in the source checkout, publish
   the checked Stable Extension output to the catalog after local build cleanup.
   Existing versions are immutable. If publication fails, launch the shortcut again
   to retry publication from the retained, verified output. Profiles using the signed feed
   receive published updates through the browser. To refresh selected local unpacked
   copies after a successful managed update or standalone release, set
   `ATLAS_EXTENSION_UNPACKED_CONFIG` in `.env` to a private JSON file with
   `catalogUrl` (the HTTPS catalog base URL) and `extensionPaths` (an array of absolute
   local folders shown under **Loaded from** in Brave). The refresh uses the private
   catalog's HTTPS feed and ZIP, preserves each folder path, and keeps a sibling
   `.atlas-previous` backup. Run `scripts/update-unpacked-extension.ps1 -Configuration <file> -ReloadInBrowser`
   to refresh on another PC or retry independently of publication. Append `-WhatIf`
   to see which folders would change. The catalog publishes only Stable, so the
   optional `devExtensionPaths` array lists folders that receive a local dev-channel
   build of the checkout instead, for agent testing against Desktop Dev. The refresh
   skips them while the checkout has uncommitted tracked changes, builds beside each
   folder and keeps the same `.atlas-previous` backup. Run
   `node scripts/refresh-dev-unpacked-extension.mjs` to refresh them on their own.
   Normal package download caches and updater state remain available for future runs.

   After replacing a folder, the updater asks the matching Desktop app to reload
   the unpacked extension in Brave. Keep Developer mode enabled and pair each
   extension with its own local Desktop channel. The updater checks the running
   version when the extension reconnects. It leaves open tabs alone.
   If Atlas Dev is closed or does not answer, the updater notes the missed Dev
   reload in `%LOCALAPPDATA%\AtlasBuild\missed-reload-dev.json`. Atlas Dev runs it
   once the extension connects after its next start.

   If the previous extension predates automatic reload, click **Reload** once
   on `brave://extensions` for each copy. The updater also shows the folder to
   reload if Desktop or Brave is closed or the new version cannot be verified.

9. Push each repository's last released commit to `main` on GitHub, without forcing.
   This includes the version commit and every earlier local commit that the release
   contains. Commits made after the release was captured wait for the next one. A
   failed push leaves the release installed, prints the reason and ends the run with
   exit code 1. Run the update again to retry; finished repositories are not rebuilt.
   Dry runs, and updates that stop before finishing, push nothing. The separate
   Extension release (`npm run release`) pushes its tagged commit the same way; the
   tag itself stays local.

Commit desired source updates to local main before rebuilding, or use the commit
choice in the launcher. Codex determines versioning after those commits, with Cursor
used when Codex is unavailable. A change already committed to main is included even
if the larger feature remains unfinished.
Moving main after snapshot capture affects only the next run. The two captured
commits are fixed for the run, but cross-repository compatibility remains the
responsibility of the committed changes.

## Automatic repair

Before each Desktop validation pass, the updater runs the captured Rust formatter
in the isolated checkout. Formatting edits use zero Codex attempts and are saved
only after the full validation sequence passes. Rust lint still checks formatting.

Failed code validation or Extension compilation starts Codex automatically in the
isolated checkout, using the configured Codex CLI and model. The updater supplies
diagnostics from all repairable commands that failed in the same validation pass
and allows up to two Codex attempts per repository. An infrastructure failure
still stops source repair.
Codex is instructed to fix the cause while preserving the intended behavior and
validation checks. Repair uses workspace-write access; it cannot start another updater.
The captured managed scope adds only its existing `.cache/atlas-build` storage and
the controller's `.cache/atlas-runtime/runs` directory through Codex `--add-dir` flags,
so repair can use reachable managed checks. Source edits remain confined to the
isolated checkout; Dev state and local provider credentials stay outside these grants.
Invalid cache roots stop repair before Codex starts.
On Windows it prefers Codex's compatible native MXC sandbox, preserving the same
workspace and approval boundaries. Codex retains its policy and compatibility
fallback; the updater does not change saved sandbox settings.
Codex receives closed stdin so it can begin from the supplied prompt. The managed
supervisor keeps its separate liveness pipe and process containment.

The captured command failures are the repair's reproduction evidence. A sandbox-only
failure to run an optional focused check does not stop an evidence-supported source
fix; Codex reports that verification as deferred to the updater. The updater runs
the complete checks under its managed runtime before accepting any repair. If Codex
returns no edits, the updater supplies its bounded, redacted final message to the
next attempt. Empty attempts share the same two-attempt budget as failed fixes;
exhaustion stops without publishing an unverified repair.

After a change, the updater runs that repository's complete check sequence again.
Dependency changes reinstall npm dependencies before checks. A changed Cargo manifest
resolves every independent Cargo workspace with `cargo update --workspace`, including
workspaces that share path dependencies, while preserving unrelated locked versions.
Changes to validation commands, release versions or frozen provider fixture
definitions stop recovery.
A passing repair becomes a local source commit at the already-prepared version,
then the update continues. The original main commit must still match, and a main
checkout must be clean; otherwise the repair is saved without overwriting live work.

Dependency installation, missing executables, cancellation, storage admission or
ownership errors, compiler cache errors, Desktop build/install, publication and
cleanup failures stop with diagnostics.
Codex authentication/quota failures and repairs that make no changes also stop.
Repair does not fall back to Cursor. Dry runs do not invoke repair.

Repair logs, summaries and patches are retained beside the updater log. Verified
repairs also have a Git recovery bundle and JSON receipt there. A repository whose
checks fail is not published. Interrupted source/index/version-state publication
is reconciled from `AtlasBuild\\repair-publication-state.json` before version review.
The recovery bundle needs the captured source commit in the original repository.

## Progress and logs

The interactive terminal uses blue repository headings and a single active line
that updates in place with elapsed time, a completed-step bar and steps remaining.
Each finished step leaves one green success line; failures are red and outstanding
actions are yellow. Repeated heartbeat lines and commit-message chatter are omitted.
Step counts are not estimates of compilation percentage or remaining build time.
Redirected output uses plain step transitions without animation or ANSI colors;
`NO_COLOR` disables colors in an interactive terminal too. The detail-log path is
shown at completion or failure, and the log contains the full outstanding step list.
Raw compiler, npm, test and installer output goes to
the Desktop scope's managed diagnostics directory, printed by the updater. Detail
logs are capped at 16 MiB and share the seven-day/1 GiB retention policy. The latest
launcher summary is `%LOCALAPPDATA%\AtlasBuild\update-latest.log`. The window still waits for **Press Enter to exit**.

Use `-DryRun` to inspect captured main commits and rebuild decisions without
building, publishing, changing versions or invoking Codex:

```powershell
pwsh -NoProfile -File D:\code\wyxos\js\atlas-extension\scripts\rebuild-atlas.ps1 -DryRun
```

## State and recovery

`AtlasBuild\isolated-state.json` records successful builds separately from the
legacy `state.json`. `AtlasBuild\version-state.json` records completed reviews,
including no-bump decisions, and any version commit being published. The first
version review uses the latest committed version declaration as its baseline;
the last successful build is not a substitute for version review. Unchanged
source reuses its decision. Missing output or failed checks/builds/installations
reuse the prepared version; successful repositories are skipped on retries.

Desktop's version commit updates `package.json`, a tracked root lockfile and its
root package entry, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the Atlas
package entry in `src-tauri/Cargo.lock`. Extension updates `package.json`,
`manifest.json` and its root lockfile only when tracked. Dependencies keep their versions.

Version publication holds Git's index lock, verifies the captured main commit,
and changes only version-file entries. Skipped source edits and staging remain
untouched; conflicting edits to a version file stop before publication. A saved
plan recovers interrupted file/ref updates before offering source commit choices.
Only original or planned version contents are accepted during recovery. A leftover
Git index lock is never forcibly removed by version recovery.

`AtlasBuild\update.lock` prevents overlapping unified updates. When the interactive launcher finds an existing lock, it asks **Recover interrupted update and retry? [y/N]** before the final Enter-to-exit prompt. Enter or No leaves the lock in place. Yes runs the checked recovery and retries the update once. If the previous updater is waiting for a choice about uncommitted changes, the launcher asks **Stop previous update and restart? [y/N]**. Yes cancels that prompt and waits for the original updater to release its own lock. If someone already answered the original prompt, recovery stops.

Recovery refuses other live owners, surviving builds or installers, and processes it cannot verify. A running Atlas Dev window can stay open when the launcher verifies its Tauri and Cargo parents. There is no unconditional force-unlock option. Redirected/unattended runs do not prompt; use `-RecoverLock` explicitly after an interruption. Dry runs do not recover locks. The storage manager removes abandoned registered workspaces after their OS leases end; legacy workspaces require its verified migration.

Recovery follows Atlas process ancestry, including surviving children of the stale
owner. Recognized Git read operations outside that ancestry and the verified system
Windows Installer service do not block recovery; Atlas installs with NSIS. Mutating
or unknown Git commands, other installer clients and uncertain build processes still
block, with process names and reasons shown beside their PIDs.

Cleanup failures are reported and retried on a later build. The updater obtains its
storage scope from Desktop's maintained controller before executing commands. Its
processes are supervised even when a captured revision predates the manager. Nested
current commands reuse that validated scope; old hard-coded outputs remain within
the registered disposable snapshot. Retained targets are separate from dev targets
and are pruned automatically, oldest first, only when inactive and their drive
runs short of free space. Both
repositories need the managed-storage controller change before this updater runs.
Do not run the low-level rebuild scripts concurrently with the unified updater.

The compile-only **Rebuild Atlas Extension** shortcut and **Atlas Desktop Dev**
continue to use current development sources. This isolated workflow applies to
**Update Atlas (Desktop + Extension)**.

For an unattended build of committed main, pass `-SkipUncommitted` to the PowerShell
launcher or `--skip-uncommitted` to the Node entry point. Without this flag, a
noninteractive run with dirty main stops instead of silently choosing to commit.
Codex source review logs use `AtlasBuild\commit-<repository>.log`; version reviews
use `AtlasBuild\version-<repository>.log`. Cursor retries use the matching
`*-cursor.log`. A failed/refused review or a concurrent main commit stops
preparation. Git's index lock protects staging while commits are published; newer
working files are never reset.

Desktop frontend tests run with four workers to keep cold module transforms from
timing out short tests through CPU contention. Codex's input-only review uses
[non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode).

All seven Desktop validation gates remain required. Lint and the development
renderer build run first. Frontend tests then overlap the native branch, which
prepares media tools and the bundled extension before Rust warnings and Rust tests.
The native branch remains sequential. A failure prevents later native gates from
starting, but already running commands finish before repair or cleanup. Repairs
rerun all repository checks. Installation starts only after both branches pass.
Frontend commands use the maintained Desktop controller's explicit frontend-only
resource mode; older controllers may serialize these commands until updated.

Snapshot Git operations run together in one supervised process per repository;
provider snapshots share one supervised batch. Each checkout still receives only
its captured commit and an independent Git object store. A checkout kept from an
earlier run is fetched, force-checked-out and cleaned in place; Git rewrites only
files whose content differs.
Lockfile-based installs use npm's verified download cache with `--prefer-offline`.
Installs without a committed lockfile use `--prefer-online` to refresh registry
metadata before resolving dependencies. Both still install in each snapshot.

Completed and failed steps write `updater-timings.json` beside the detailed update
log, including retries and scope cleanup. Captured Desktop revisions that run the
older Rust test suite retain its total duration. Additional lines show measured Cargo test compilation, test
execution, setup and cleanup, and remaining runner overhead or unassigned time.
Execution includes any compilation performed by Rust's documentation tests.
Setup includes preparing the disposable database engine and building its test
supervisor. The earlier **check Rust code** step keeps its separate timing.
Missing compilation boundaries are reported as unknown rather than estimated.
Overlapping frontend and native stages retain their own start offsets and
durations. Their durations add up to more than elapsed time; use the run's total
for wall-clock comparisons.
These details are nested under that attempt's `rustTests` field in the updater
report; they are parts of the existing step, not extra stages to add to its total.
The native report is retained as `rust-test-timings.json` in that same directory;
retries use `rust-test-timings-2.json` and subsequent numbered files. Each attempt
uses only a newly written report. Older Desktop revisions retain combined Cargo
timings and explicitly report that the compilation/execution split is unavailable.
Missing or invalid native reports do not change the original command's result.
Native stages can also include aggregate `compilerCache` statistics. These are
before/after differences from the shared compiler server, so concurrent clients
may contribute. Unavailable statistics do not fail a check. Cache hit ratios use
hits and misses; request counters can be zero during client-side compilation.
The installer step also retains its combined duration. Its nested `installer`
details separate importer preparation, native compilation, packaging/finalization,
graceful shutdown and installation. Cargo's reported release-build duration
measures native compilation; Tauri's pinned **Built application** message marks
the start of packaging/finalization. Frontend hooks and other preceding work stay
in preparation. Missing or changed messages leave those durations unknown.
Desktop's launcher also writes `installer-stage-timings.jsonl`, one line per
stage it runs around Tauri: starting and stopping, the Vibe and yt-dlp checks
and preparing media tools, the bundled Extension and the model runtime. The
summary lists them and takes them out of the unassigned time, unless they add up
to more than that time. Older Desktop revisions write no such file.
The content-free `installer-timings.json`, `installer-build-timings.json` and
`installer-stage-timings.jsonl` reports are retained alongside the build diagnostics.

Reopening happens after build-scope cleanup. A separate
`installer-reopen-timings.json` report measures starting the installed process,
and is nested under the updater's existing cleanup stage as `installedReopen`.
It does not measure when the app finishes loading. These nested measurements
are parts of the existing step totals; do not add them again to the total run.
The reports survive removal of the temporary source checkout. The updater report
starts after build-scope acquisition; use the outer transcript for total elapsed
time including version review and initial storage setup. Compare cold and warm
builds separately: retaining a compiler cache does not eliminate the first build.

The installer controller accepts an explicit RepositoryRoot and honors the dedicated
CARGO_TARGET_DIR. The controller runs from the maintained Desktop launcher scripts;
all npm/application inputs come from the captured checkout. Importer preparation
uses the assigned target for current revisions and an owned snapshot output directory
for compatibility with older main revisions.
Temporary build workspaces do not use Cargo cache junctions. Installation closes
only the installed app being replaced, leaving isolated worktree apps running. The
outer launcher reopens the installed app after releasing the build job, with the
disposable build environment removed.

Installed-executable verification compares every byte with the built executable,
allowing only Tauri's single fixed-width bundle marker change from
__TAURI_BUNDLE_TYPE_VAR_UNK to __TAURI_BUNDLE_TYPE_VAR_NSS. Tauri restores the
unbundled marker in the build output after NSIS packaging. Any other byte change,
size difference, missing marker or ambiguous marker is rejected. Native validation
prepares both the bundled extension and pinned media tools before Rust checks/tests.
