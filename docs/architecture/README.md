# ZLink architecture migration

Baseline: main fc653fa6fa4d11e07a261739da5bdfb9aa4366d1.
This is an incremental migration, **not** a rewrite or app redesign. Existing public APIs, trip data, user settings, sync behavior, native bridge and visual assets remain compatible.

## Ownership and dependency policy

| Context | Current owners | Future policy |
|---|---|---|
| Telemetry acquisition | src/obd, src/telemetry/engine.ts, sources.ts | Transport and native adapters at edge; validated readings inward |
| Performance | core dyno, runs, gearRatio, abtest | Framework-free calculations |
| Coaching | core shiftLight, coach, downshift; mobile shiftCoach; Kotlin ShiftLightCore | Shared decision contracts, native delivery |
| Trip lifecycle | engine, db/trips, sessionGuard | Explicit use cases and trip repository |
| Vehicle profile | settings, tires, shifterProfile | Recorded setup snapshots, validated model |
| Vehicle health | alerts, derived, healthCheck, watchCoach, CockpitCore | Shared signal assessment and typed decision, presentation outside |
| Maintenance | service, db/garage | Service policy distinct from persistence |
| Drive intelligence | raceEngineer, trends, desktop aiContext | Domain analysis independent of AI provider |
| Trip exchange | bundle, driveSync, desktop library/platform | Versioned contract and replaceable adapters |

Dependency direction: presentation -> use case -> domain. Platform adapters implement ports defined by the application/domain, not vice versa. Shared telemetry-core must not import app or external packages. New core/src/domain modules must avoid the mixed barrel and known outbound client, visualization and simulation modules. This first guard checks static module edges (including type imports, literal dynamic imports and require), not every transitive or runtime behavior. Existing mixed modules are explicitly migration debt, not an invitation to add new coupling.

Run `node --test scripts/tests/architecture.test.mjs` and `node scripts/check-architecture.mjs`. For the current dependency inventory, run `node scripts/check-architecture.mjs --graph > architecture-graph.json` outside tracked paths. CI also verifies the protected viewer Git tree and working tree. Never bypass that guard to alter shared/viewer without explicit owner approval.

## Migration order and gates

1. Baseline and protection — inventory, import gate, viewer lock, tests (this change).
2. Historical vehicle setup — record at trip start; legacy/solo history explicitly unknown; no retroactive guesses. Preserve bundle schema, checksums and existing trip IDs.
3. Trip analysis and repository — extract deterministic analysis, transactional/idempotent finalization; preserve DB/API compatibility.
4. Signal and health — shared typed severity/validity, retain verified/stale and device-specific presentation rules.
5. Engine decomposition — introduce narrow use cases behind compatibility facade; do not change polling scheduler or cue timing without measurements.
6. Cross-platform consistency — shared replay gap/cursor policy, parity vectors for Kotlin gear and calibration, standalone profile availability; preserve platform scheduling.
7. Events/use cases — typed lifecycle, deduplicated asynchronous sync and AI; no blocking of live sample processing.
8. Shared package cleanup — separate domain, contracts, simulation and provider adapters incrementally; no premature removal of existing exports.

Each slice requires characterization and new behavior tests, TypeScript/Jest, Wear native tests/contract gate, applicable APK/Studio/device probes, and no viewer diff. Device testing with physical car/phone/watch/Windows remains distinct from automated CI.

Keep PRs draft and do not mark ready, merge, release, or install without owner approval: this repository has an automatic merge workflow for non-draft PRs.

## First draft integration checkpoint

- Implemented: architecture guard and viewer pin, historical setup provenance for newly recorded phone trips, retry-safe transactional finalization.
- Extracted: deterministic trip analysis and trip record types from SQLite; existing imports remain compatible. A full repository port and application orchestration are still pending.
- Extracted: health severity, kind and signal predicates into core; existing mobile alert wording, units and ordering remain in the presentation adapter. Native wrist policies retain their existing behavior.
- Shared: mobile and Studio replay cursor and recording-gap rules. Both now use a gap strictly greater than 2 seconds and the first 250 ms as normal sample grace; this deliberately aligns Studio's former 1-second threshold and mobile's former zero-grace behavior. Clocks remain independent.
- Pending: acquisition engine lifecycle decomposition, repository/application ports, standalone watch profile and Kotlin parity extensions, typed lifecycle event delivery and sync/AI deduplication, and remaining core package exports/boundaries. Historical trips lacking setup continue to be explicitly unknown; fallback numeric calculations may use assumptions.
- Device acceptance: test adapter connection/reconnection, recording/database migration and repeat finalization, phone/watch cues, standalone watch capture, existing-trip replay and Studio sync before any release. Native and device acceptance are not established by TypeScript/Jest or a Studio web build.

## Reliability integration from obsolete PR #21
This follow-on ports the recording coordinator behind an injected Store interface, preserving the live polling/shift scheduler. SQLite migration v11 adds a stable watch import key, batch sequence identity and pending Drive handoff, without changing the v10 setup snapshot. Phone samples retry in order; bounded memory drops are recorded in summary.saveGaps when finalization succeeds. Samples still in memory when the process dies cannot be recovered, and a failure before a gap is committed may lose the explicit gap metadata. Startup recovery finishes persisted unowned phone trips at the last saved frame. Watch imports validate the transfer, commit dependent rows atomically, then finalize and request acknowledgement; native send acceptance does not prove watch receipt, so redelivery is idempotent. Original unkeyed historical watch imports cannot be deduplicated retrospectively. The new recording banner reports storage failure and retry state.
Portrait and landscape replay use the same cursor; failed reads can be retried, and stale requests are ignored. Studio focused controls retain their keyboard input. The newer Studio cache already verifies writes and preserves older successful copies; additional cache concurrency/restart tests, sensor provenance/charge-air policy and native wrist staleness parity are outstanding; do not merge the old branch wholesale. No viewer modification.
