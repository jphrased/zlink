# ZLink UX consolidation: release verification

This is a staged presentation cleanup based on the post-PR #39 baseline. The goal is fewer duplicate displays and controls, not fewer capabilities. All stages are draft until their own native verification is complete.

## Review and merge order

1. PR #40: phone Data and Trips (Overview, All Sensors, Diagnostics; recap/history; separate Overview, Replay, Analysis).
2. PR #41: Garage (Connections, My Vehicle, Driving & Coach, Advanced & Privacy).
3. PR #42: Studio (one sync action, one trip library, one Inspector).
4. PR #43: live Telemetry; Showroom keeps the 3D twin.
5. PR #44: Wear OS parked/drive menus.
6. Final cleanup: move the Portrait Drive visual-effects and automatic-view settings into Garage; eliminate duplicated Landscape Cockpit readings while preserving safety cues.

The draft PRs are stacked so each diff is reviewable. **Do not mark the entire stack ready at once.** The repo auto-squash-merges non-drafts targeting main after fast CI. Once a predecessor is merged, transplant only the next phase's changes onto the new main, retarget/rebase the next draft and re-run its checks. Verify its diff does not repeat earlier changes. A screenshot being generated does not mean it has been visually reviewed.

## Gates before ready-for-review

- TypeScript: `npm run typecheck`
- Tests: `npm test -- --runInBand`; 36 suites, 498 tests at the current candidate.
- Studio: `npm --prefix desktop run build`, Windows CI and manual Windows launch.
- Wear: Android pre-release test and Kotlin release unit/build checks; real Watch Ultra smoke-test.
- Android device-probe artifacts: inspect full resolution PNGs and accessibility XML, not just workflow status.
- Compare the direct diff against the final main baseline. No changed files or untracked additions in `shared/viewer/`; no changes to global theme, Coach PR #29, the Portrait Drive Skia cluster or its pure geometry helpers, telemetry-core, dependency manifests/lockfiles or recording engine.
- Existing ESLint debt is not part of this scope; do not introduce new lint findings.

## Manual regression checklist

| Surface | Verify on device |
|---|---|
| Phone Data | Offline values unavailable; reconnect does not show old values as live; demo is labeled; all standard/custom channels reachable; search, pin/promote, PID scan, trouble-code reading and history remain reachable. |
| Phone Trips | Latest recap appears once; filters, short trip visibility, history, opening a trip, deletion/export and older trips still work. |
| Trip Detail | Overview → Replay → Analysis and back; playback starts/pauses/seeks across gaps; route, engineer chat, bookmark jump and diagnostics are reachable. Chat and replay position survive section changes. |
| Garage | All four sections open, back navigation works, Live connection shortcut opens Connections; OBD connect/disconnect/reconnect, phone-only/demo, watch link/test, calibration, service/mods, AI, Drive uploads/privacy, backup/restore, and updates stay accessible. |
| Telemetry / Showroom | Showroom still orbits, X-Ray and Demo Pull work; Telemetry no longer duplicates 3D stage; speed/gear/load, charts, all promoted channels and live-context engineer chat work; phone GPS remains distinct from OBD. |
| Portrait Drive / Coach | Compare Drive reference, WOT, reduced-motion and offline probes with PR #39. Gauge art, 6,800 RPM redline, shift thresholds, demo honesty, warm-up protection and Coach visual/haptic behavior are unchanged. Toggle Drive effects in Garage and verify they still affect only Portrait Drive. |
| Landscape | Drive, Shifts, Thermals and parked Diagnostics remain accessible; oil/coolant/current air on the left; additional temperature/speed channels on the right; mark/bookmark, 3D, shift and warning cues still work. |
| Studio | Only one Sync Now with library open/collapsed; real trip import, drag/drop, demo samples, Drive folder and sign-in paths, selection A/B, Replay, report, chart workbench, actual time/gaps, Channels diagnostics and Ask Coach work. Test a smaller window and 1920×1080 or larger. |
| Watch | Parked → Test Haptics / Calibrate Shifter / shared shift picker; Drive menu → same picker; Settings brightness and keep-screen-on; live and ambient shift cues, link loss, solo save/retry, pending sync, bookmark, mark issue, and thermal screen. |

No merge or production APK installation is implied by a local compile or successful fast workflow. Preserve the last known-good release until visual and functional verification is complete.
