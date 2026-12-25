# Studio Checks

Frontend tests use the same hang watchdog locally and in CI on every platform.
`web/test/hang-watchdog.ts` owns the 15 s bound for Vitest.
It detects a witness that does not finish; it is not a speed assertion or a delay
for readiness. Wait for observable DOM or owner state instead.
A case mounts the whole App only if it checks something across regions (navigation,
shell placement, focus moving between regions, two regions agreeing); otherwise it
mounts the owner it tests, with no more data than its assertions need (#596).

Chores runs `gh workflow run Checks --ref BRANCH` for review rounds. This runs
both Checks and exact-pair owner acceptance on Ubuntu only.

For the integration batch, dispatch exactly one Checks run on `land/batch`:

```sh
gh workflow run Checks --ref land/batch -f all_oses=true -f look_base="$batch_base"
```

`batch_base` is the exact main SHA used to assemble the batch. Before moving
`main`, verify the run's head is the exact batch tip, and require Checks and
exact-pair owner acceptance on all three OSes. A Linux review run is not batch
qualification. A main push reuses a successful exact-SHA Checks run only if all
six jobs actually passed; otherwise it runs all three OSes. A skip-only run is
not reusable evidence.

Also require the Storybook visual job to succeed on that exact batch or be
fully covered by the landing owner's `look_ok` records. The job itself always
fails for changed pixels, dimensions, or added or removed story captures;
geometry is diagnostic only. For a visual failure, the landing owner verifies
the artifact's `before` and `after` against the exact base and batch tip and
matches every `blockingCaptureIds` entry to a `look_ok` record for a task SHA in
that batch. Each record holds the repository, Issue, exact task SHA, capture
IDs, and `user_ok` or reasoned same-look provenance. A different SHA (including
a rebase) or capture ID needs its own decision. Checkout, build, capture,
artifact, or other job errors are not approvable visual failures. Do not
redispatch the batch to apply a decision.

## Exact-pair owner binary cache (#119)

The owner job still checks the official source checkout against Studio's manifest
and lock on every run. It restores only the exact Core SHA, Rust target, toolchain,
runner and build-settings key, with no fallback. On a miss it builds the locked
release binary from that checkout. On a hit, the cache trusts the exact key and
GitHub's ref isolation; the binary is not independently attested. Both paths
verify the official source checkout, manifest and lock, check the binary's
reported version against the verified package, and run the full integration
suite. Only successful integrations on `main` or `land/batch` in the official
repo save entries. A batch entry can be reused by subsequent batches on that ref.

Historical step timings from the existing run records (build and version check /
integration suite):

| Run | Ubuntu | Windows | macOS |
|---|---:|---:|---:|
| [45275011488](https://github.com/tya5/shellboy-studio/actions/runs/45275011488) | 6m 54s / 5s | 16m 30s / 23s | 23m 16s / 25s |
| [45279689684](https://github.com/tya5/shellboy-studio/actions/runs/45279689684) | 6m 23s / 4s | 17m 03s / 22s | 11m 11s / 19s |

Both runs predate binary caching. On a verified cache hit the build step is
skipped, but restore, verification and integration still take time. No existing
post-change hit record is available; no wall-clock savings are claimed and no
measurement run was dispatched.

## Candidate and release packaging

During development, Studio main may pin an exact commit already on Core main,
never a Core task-branch tip. Release packaging also requires the official
published stable Core `vX.Y.Z` tag for the locked Core version to resolve to
that exact pin. A matching version string or an unpublished tag is not enough.
The release guard stops before building or drafting; it does not change the
pin. Development candidates do not require a published tag.

Packaging requires proof from `ci.yml` for its exact Studio commit, not just a
successful Checks badge. The guard checks the official Core revision in that
commit's manifest and lock, then requires one completed successful attempt with
all three Checks and all three owner jobs, including each owner's Core pin
verification and integration suite. Candidates require a dispatched Checks run;
release tags may also use qualifying main-push Checks. A missing, skipped, or
unfinished proof stops packaging. Checks still runs the owner suite; candidate
and release workflows do not run a second copy. Release builds and the draft
verify the exact tag commit; the desktop jobs still verify the official Core
source and the published stable Core tag.

### Bundled Core in release packages (#524)

Release desktop packages (macOS ZIP, Windows ZIP, Linux AppImage) bundle the
published Core release asset for the pinned Core tag, not a Core compiled by the
release workflow. `tools/fetch-core-release.py` downloads
`shellboy-vX.Y.Z-<target>.{tar.gz,zip}` and `SHA256SUMS` from the Core release
(`tya5/shellboy`), and `tools/core_release.py` requires the asset to be
listed exactly once in `SHA256SUMS` with a matching archive digest, then
unpacks the executable. Before the fetch, `tools/verify-desktop-core.py --release`
requires the pinned commit to be the published stable Core tag; after it, the
same script compares the binary's `--version` with the pin. A missing release, missing asset or checksum mismatch fails the job; there
is no fallback to a source build. Core publishes assets for
`aarch64-apple-darwin`, `x86_64-pc-windows-msvc` and `x86_64-unknown-linux-gnu`;
`tools/test-core-release.py` requires every Studio recipe target to map to one of
them.

Main builds, candidates and the exact-owner Checks between releases still build
Core from the pinned commit.

CLI and desktop packaging use dependency caches scoped by OS, target, Rust
version, build mode, lock and Core revision. The frontend and locked Cargo
commands run on both hits and misses; the cache is not a candidate artifact.
To promote tested candidate bytes, preserve and verify those exact archives
and their provenance. Rebuilding for a draft is not promotion of a candidate.

### #26 baseline (existing run records, no new dispatch)

Both runs used Studio `d32de25bc072fb71505acc1fe9d9e2cd9d6c8df7`.

- [45180070906](https://github.com/tya5/shellboy-studio/actions/runs/45180070906): the guard failed in 4s and packaging was skipped. There are no build or cache measurements in this run.
- [45199779709](https://github.com/tya5/shellboy-studio/actions/runs/45199779709): the guard passed in 4s, then the duplicate Ubuntu owner job took 8m 09s (Rust cache hit; Core release compilation still took 7m 20s). The macOS arm64 CLI Cargo cache missed and its release compilation took 5m 48s. The macOS desktop build had no Cargo cache; its Studio and Core release compiles took 10m 24s and 19m 23s. Windows and Linux CLI caches also missed (release compiles 5m 43s and 5m 24s). Overall elapsed time was 44m 06s; the last job was the macOS desktop app (30m 44s, after the owner gate and runner wait).

The new DAG removes the measured duplicate gate, not the compile jobs.
Those runs predate this workflow change: they do not measure wall-clock
savings or warm-cache performance on the new cache keys.

## Web test readiness (#322)

Vitest setup rejects real timers in unit and component tests, including calls
from shared test helpers. Mount fixtures provide an inert product scheduler
without changing globals. For timer behavior, pass a manual scheduler and
deliver the one timeout or frame boundary the test owns. `npm run check` also checks Python and shell sources in the owned tool and
capture directories. Exact counts after a causal boundary remain valid when
the count is the contract (for example, a bounded read or no duplicate send).

Reserve the exact fixture request before triggering it, answer it explicitly,
and let incidental owner calls receive their fixture replies independently.
Flush the causal operation or signal publication with `act`, then assert the
committed state once. Browser witnesses subscribe to lifecycle, socket, and DOM
notifications instead of repeatedly reading state. The 15-second test watchdog
reports hangs only; it never establishes readiness.

When frame scheduling is the behavior under test, use
`web/test-support/manual-scheduler.ts` to deliver the queued callbacks exactly at
the fixture's simulated boundary. Do not use its frame count to infer that a
screen is ready. Standalone Console browser scripts unreferenced by an automated
entry point were removed; historical validation reports may name their old paths.
The Ubuntu exact-owner job runs the retained tail browser witness with a
disposable profile and the shared Chrome keychain flags; local synthetic and installed-device evidence remain distinct.
