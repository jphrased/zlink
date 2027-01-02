# Galaxy Watch Ultra: shift cockpit and shifter calibration (watch 1.1)

## What's on the watch

**Cockpit** (any live drive, or Demo Drive): segmented RPM ring on the perimeter, gear in the centre (`—` when
unknown), RPM under it, one link dot at the top, Bookmark at the bottom. Tap the centre for the drive menu (Mark
Issue, launch timer, modes, thermal, settings, Stop Demo).

| State | Ring | Text |
| --- | --- | --- |
| cruise | dim rpm sweep, full at the shift target | gear, rpm |
| approach | fills white toward the target | `1,200 TO SHIFT` |
| ready | whole ring amber | `300 RPM` |
| shift now | solid thick Z-Yellow ring (no flashing), longer pulse | white `↑ 4TH`, `SHIFT NOW` |
| over-rev | steady red | `OVER-REV`, `↑ 4TH`, rpm |
| post-shift | quality tint for ~1 s | `ON TARGET` (phone judged it) / `LATE SHIFT` … / `SHIFT CONFIRMED` (gear change only) |
| rpm stale | dimmed, amber link dot | gear, `RPM STALE`, `SHIFT CUES PAUSED` (phone connected, rpm reading old) |
| link lost | dimmed, red link dot | `LINK LOST`, `SHIFT CUES PAUSED` (no shift buzz until fresh frames; expired cues dropped) |
| critical | steady red | `COOLANT TEMP` / `OIL TEMP` and the reading |

Link dot: green = fresh data the shift cues can use, amber = connected but rpm stale, red = link lost.

The critical face comes only from verified RZ34 channels (coolant PID 05, oil temp PID 5C) with a reading younger
than 15 s over its limit (coolant 226 °F, oil 245 °F, same as the phone's heat alert; clears 3 °C below).
Over-rev is its own state from the verified rpm. Oil pressure (not verified on the RZ34) and estimated knock still
buzz but never take over the face. Older phone builds don't send reading ages, so they never show it.

Bookmark: a light 18 ms tap (lighter and shorter than every shift pattern) and `BOOKMARKED`. If the link is down
the watch stores it and shows `SAVED ON WATCH · PENDING SYNC`; it goes to the phone when frames return.

The screen is not held on during a drive (since PR 102, for battery): it rests when the wrist goes down or after the
watch's own screen timeout. Wrist down (ambient): thin ring outline and the gear only, with Always On Display on; otherwise dark. Buzzes keep coming. Raising the wrist brings back the live state of the
same drive. Demo sessions show `DEMO` next to the link dot.

**Parked view**: last-drive recap (duration, shifts, one timestamped best shift, wrist agreement), Test Haptics
(Standard / Strong; Ready, Shift Now, Urgent), Calibrate Shifter directly under it, Demo Drive, ring theme.

## Acceptance test (installed build on the Watch Ultra)

Deploy from the PC with `bash scripts/deploy-watch.sh` (see `docs/watch-dev-deploy.md`), or install the release
build once it is on `latest`.

1. **Haptics by feel.** Parked view → Test Haptics. Pick Standard, eyes closed, wrist lowered: Ready (2 pulses),
   Shift Now (1 long pulse), Urgent (rapid burst). Repeat with Strong.
2. **Demo Drive.** Parked view → Demo Drive (about 18 s). Lower the wrist: you should feel Get Ready, then Shift
   Now about 0.6 s later, then on the 3rd gear pull only Get Ready. During LINK LOST and after `BACK ONLINE`
   nothing else buzzes. Raise the wrist: the cockpit shows the same demo. Settings → Session Log lists
   `slShift dropped: link lost`, `slOver dropped: stale`, `slReady dropped: dup`.
3. **Reconnect.** In a real (or phone-simulator) session, turn the phone's Bluetooth off for 5 s and back on. The
   cockpit shows LINK LOST, then comes back; no old buzz plays.
4. **Bookmark.** Double-press Back (or the Bookmark chip). The cockpit shows `BOOKMARKED`. After the drive, open
   the trip in phone replay and in Studio: the bookmark sits at the moment you pressed it.
5. Repeat 1–4 on the installed release build on a real drive.

## Calibrate Shifter (parked, engine off, parking brake on)

Neutral → 1st … 6th → Reverse (optional, SKIP) → hand on wheel (optional, SKIP), then the whole round again.
Each gear: start in Neutral, tap GO, shift, rest the hand on the knob ~1.5 s. A capture fails (RETRY) if the hand
moves during the hold or the watch has no orientation data. The review heads with `X / Y GATES RELIABLE` (Y = the
gates tested in that review: 6 after a full round, 4 after redoing 4) and says each flagged gear plainly
(`3RD · TOO SIMILAR TO 4TH`, `5TH · TRY AGAIN`); tap a gear for its angle and timing. REDO FLAGGED goes straight
through only those gears, two passes. The old profile stays in use until
SAVE PROFILE; CANCEL keeps it. Review Saved Profile → tap a gear to recalibrate only that gear; Reset Profile.

Saved as schema-2 profile (`packages/telemetry-core/src/shifterProfile.ts`), versioned, for the 2025 Z Performance
6MT and the right wrist, and sent to the phone inside `/zlink/gate_profile` (older phone builds read only `gates`).

While driving, each settled wrist throw becomes a candidate gear or Unknown. It never changes the gear shown or a
shift cue. When the drive ends the watch compares the candidates with the OBD gear changes and writes the result
to the session log, which lands in the phone's drive black box (`[watch wrist] …` lines): agree, disagree,
uncertain (Unknown), missed (no throw), false positive (steering / reaching), unverified (no valid OBD gear).

### From the phone (Dec 24)

Coach → WATCH CALIBRATE, or Garage → Shifter calibration. The watch opens by itself, and the gears are picked on the phone:
put the lever in a gear, right hand on the knob, tap that gear with the left hand, hold still until the watch buzzes. Any
order, each gear twice (Reverse optional), then FINISH and SAVE. With a saved profile, one gear can be redone on its own.
Needs a watch app from after build 262; the phone says so when the watch is older. The watch's own START flow is unchanged.

Gears are compared by how the wrist is tilted, not by compass direction, because the car turns after calibrating. Gears
that differ only sideways can therefore come out as look-alikes; those stay Unknown while driving.

The hold is judged by the wrist's orientation, never by acceleration: this watch leaves gravity in its "linear"
acceleration (10-11 m/s² at rest, drive of 2026-12-25). `HandAccel.kt` takes it out for shift detection, and the drive log
gets one `[watch sensors]` line saying what the sensor really gives. Ending calibration on the phone, or driving off,
brings the cockpit back on the watch.

### Calibration acceptance test

1. Complete a calibration; on one gear move your hand during the hold and RETRY it.
2. Close the watch app (swipe away), reopen: Calibrate Shifter shows the same profile version.
3. Start a new calibration and CANCEL halfway: the previous version is still shown.
4. Drive, then read the black box report: check missed shifts and false positives from steering, reaching and
   resting the hand on the shifter, and note which gears the review marks UNKNOWN.
