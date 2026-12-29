#!/usr/bin/env node
// Release gate: proves the cross-platform contract suites actually ran and passed, so a renamed,
// deleted or silently skipped test file can't let a build through.
//
//   node scripts/check-test-gate.mjs --jest jest-results.json --junit wear/app/build/test-results/testReleaseUnitTest
//
// Jest side: each required file must be in the run with >0 passed tests and no failures.
// Watch side: each required JUnit class must have an XML report with >0 tests and no failures/errors.
// Exits 1 with a GitHub ::error line for each problem.
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_JEST = [
  'test/contracts.test.ts', // phone↔watch bridge contract, shift-light.json ↔ Kotlin ShiftLightConfig
  'test/core.test.ts', // shift-light-vectors.txt up to date with TypeScript shiftLight.ts
  'test/updater.test.ts',
  'test/freeai.test.ts',
  'test/drivesync.test.ts',
  'test/salvage-recording.test.ts',
  'test/salvage-watch-import.test.ts',
  'test/salvage-replay.test.ts',
  'test/askz.test.ts', // no GPS reaches Gemini/OpenAI/share prompt; trends; multi-turn roles
  'test/studioask.test.ts', // Studio chat context has no GPS; citations land on the trace
  'test/askall.test.ts', // Coach across all drives: blanks not zeros, old G left out, drive tags, detail look-up, no GPS
  'test/coach-moments.test.ts', // Coach links open only recorded moments: made-up times never link, late/early only from a saved cue
  'test/same-road.test.ts', // a road driven before: same direction, a mile or more, no weak matches, no position in AI texts
  'test/diagnostics.test.ts', // drive black box: report + bundle have no GPS; Drive gets <trip>-report.md
  'test/engine-health.test.ts', // regimes, Welford + weather matching, no false alarms over 120 normal drives, guardrails, 2σ×3 / 3σ rules
  'test/engine-health-phone.test.ts', // silent trip log, re-learning, code scans, elevation only with the GPS opt-in
  'test/engine-health-studio.test.ts',
  'test/driver-dna.test.ts', // gear from rpm/speed, clean shifts, Coach-rate thinning, Learning/Early/Solid, who matched the revs
  'test/driver-dna-handling.test.ts', // braking from speed, corners only with trusted G, no number before 20 of them and 3 drives
  'test/driver-dna-phone.test.ts', // demo drives never count, trips untouched, no rev-match critique in AI texts when the car did it
  'test/firstdrive.test.ts', // first real RZ34 drive: pedal scaling, PID 68, knock guess, engine-off NO DATA
  'test/studio-sync.test.ts', // Studio: one trip per UUID across sync/import, companions, bad files don't block
  'test/studio-playback.test.ts', // Studio replay clock: pause/seek/rate/end/loop, no interpolation through gaps
  'test/studio-inspector.test.ts', // Studio redesign: inspector Moments groups, Compare suitability checks
  'test/studio-workspace.test.ts', // Studio workspace: event markers, frame steps, shortcut input guard, layout breakpoints, Coach moment
  'test/replay.test.ts', // Trip Replay Play regression (real 5.2 Hz timing), shared cursor, route checks
  'test/coach.test.ts', // Coach view, stale rpm, one cue per transition, CueGate TS == Kotlin, wrist gear cross-check
  'test/cockpit.test.ts', // landscape cockpit/replay: one gear answer per timestamp, linear RPM strip, honest shift analysis
  'test/showroom.test.ts', // studio stage: hero layout, shipped studio bundle, trace gaps, accent migration
  'test/studio-highlights.test.ts', // Studio highlight replay: only recorded moments, no corners from wrong G, clips in order
  'test/studio-ghost.test.ts', // Studio ghost Z: same road only, stops don't count, gap right in time and metres, true to scale close up
  'test/studio-map.test.ts', // Studio street map: MapLibre/WebGL start-up failure falls back, never throws
  'test/studio-replay.test.ts', // Studio Replay shifts: same gear answer / rev-match / boost recovery as the phone
  'test/downshift.test.ts', // Coach downshift advice (lugging / braking, never a money shift) + charge-up bar rules
  'test/dec17.test.ts', // Dec 17 drives: key-off closes the session, no stale GPS/IMU, watch relink + clock offset, Coach calibrate, replay stage
  'test/dec20.test.ts', // Dec 18-20 drives: app-pause logging, no GPS-lag knock buzz, shift cue not swallowed, G clamp, tire circ learning, recording build
  'test/dec24.test.ts', // Dec 24 drives: log kept through a retried save, auto-connect after key-off, parked G, phantom shifts, throttle plate rate
  'test/shift-cues.test.ts', // steady target, cue lead, engine-hot guard, cue record
  'test/shift-calib.test.ts', // Garage shift point edits: confirmed only, locked table untouched, bad data falls back
  'test/shift-points.test.ts', // LOCKED shift points per mode and gear: never change without Jay's permission
  'test/polish.test.ts', // Dec 21 polish: Coach lag path, fill motion, AUTO mode, auto-connect, guided calibration wizard, PSAS4 tires
  'test/charge-air.test.ts', // intake air is never labelled charge air; trips keep their sensor location; missing readings are gaps
  'test/redesign.test.ts', // Dec 21 phone redesign: Live view follow-motion, truthful watch label, Last Drive moments + seek, Data groups/health
  'test/can-diff.test.ts', // CAN Diff Finder ranking, passive listening + fallbacks, priority polling, streaming
  'test/pedal-scan.test.ts', // Mode 22 brake / clutch scan: read-only, silent vs refused, upper/lower switch ranking
  'test/pedals.test.ts', // pedal strip: clutch never inferred, shift timing, coaching colours, old trips N/A
];
const REQUIRED_JUNIT = [
  'com.jay.zlink.wear.BridgeContractTest',
  'com.jay.zlink.wear.ShiftLightCoreTest', // replays shift-light-vectors.txt through ShiftLightCore.kt
  'com.jay.zlink.wear.WristKinematicsTest',
  'com.jay.zlink.wear.WatchUpdateTest',
  'com.jay.zlink.wear.InCarTest', // cue de-dupe, haptic presets, session log, shifter calibration
  'com.jay.zlink.wear.ShiftPointsTest', // the watch alone uses the locked shift points
  'com.jay.zlink.wear.CockpitTest', // Watch Ultra cockpit states, link-lost cue suspension, Demo Drive sequence, recap
  'com.jay.zlink.wear.ShifterCalibrationTest', // two-pass calibration, ambiguity, Unknown, profile v2 fixture
  'com.jay.zlink.wear.WristAgreementTest', // wrist-vs-OBD agreement vectors shared with TypeScript
  'com.jay.zlink.wear.CalibRemoteTest', // phone-guided calibration protocol (commands, state mirror, heartbeat)
  'com.jay.zlink.wear.DriveModeTest', // mode picked on the watch: used at once, last pick wins, old phones
  'com.jay.zlink.wear.StayOnTopTest', // coming back after the music player, and when to stay away
  'com.jay.zlink.wear.WakeNoticeTest', // Android 14 full-screen intent gate: granted, denied, legacy, failing check
];

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const problems = [];
const ok = (msg) => console.log(`  ok    ${msg}`);

const jestFile = arg('--jest');
if (jestFile) {
  console.log('Jest contract suites:');
  const res = JSON.parse(fs.readFileSync(jestFile, 'utf8'));
  const root = process.cwd();
  for (const want of REQUIRED_JEST) {
    const r = res.testResults.find((t) => path.relative(root, t.name).split(path.sep).join('/') === want);
    if (!r) { problems.push(`${want} did not run (missing or renamed?)`); continue; }
    const passed = r.assertionResults.filter((a) => a.status === 'passed').length;
    const failed = r.assertionResults.filter((a) => a.status === 'failed').length;
    if (r.status !== 'passed' || failed > 0) problems.push(`${want}: ${failed} failed`);
    else if (passed === 0) problems.push(`${want}: no tests passed (all skipped?)`);
    else ok(`${want} (${passed} passed)`);
  }
}

const junitDir = arg('--junit');
if (junitDir) {
  console.log('Watch JUnit contract suites:');
  for (const cls of REQUIRED_JUNIT) {
    const f = path.join(junitDir, `TEST-${cls}.xml`);
    if (!fs.existsSync(f)) { problems.push(`${cls} has no JUnit report in ${junitDir} (missing or renamed?)`); continue; }
    const head = fs.readFileSync(f, 'utf8').match(/<testsuite\b[^>]*>/)?.[0] ?? '';
    const n = (k) => Number(head.match(new RegExp(`\\b${k}="(\\d+)"`))?.[1] ?? NaN);
    const [tests, failures, errors, skipped] = ['tests', 'failures', 'errors', 'skipped'].map(n);
    if (!(tests > 0)) problems.push(`${cls}: no tests ran`);
    else if (failures > 0 || errors > 0) problems.push(`${cls}: ${failures} failures, ${errors} errors`);
    else if (skipped >= tests) problems.push(`${cls}: every test skipped`);
    else ok(`${cls} (${tests - (skipped || 0)} passed)`);
  }
}

if (!jestFile && !junitDir) problems.push('nothing to check: pass --jest and/or --junit');
for (const p of problems) console.log(`::error title=Contract test gate::${p}`);
if (problems.length) process.exit(1);
console.log('Contract test gate passed');
