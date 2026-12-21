package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Watch Ultra cockpit: link-lost rules and cue suspension, what the circular face shows in each state,
 * Test Haptics distinctness by timing alone, bookmark clock, parked recap, and the Demo Drive sequence.
 */
private typealias L = CockpitRules.Link

class CockpitTest {
    // ---- link state ----
    @Test fun linkGoesLiveLostThenNone() {
        assertEquals(L.NONE, CockpitRules.link(10_000, null, 0))
        assertEquals(L.LIVE, CockpitRules.link(10_000, 9_000, 0))
        assertEquals(L.LOST, CockpitRules.link(10_000, 10_000 - CockpitRules.LINK_LOST_MS, 0))
        assertEquals(L.LOST, CockpitRules.link(100_000, 10_000, 0))
        assertEquals("drive over after 2 min", L.NONE, CockpitRules.link(10_000 + CockpitRules.DRIVE_END_MS, 10_000, 0))
        assertEquals("phone ended the session", L.NONE, CockpitRules.link(10_000, 9_900, 9_950))
    }

    @Test fun shiftCuesWaitForFreshTelemetrySafetyAlertsNever() {
        assertFalse(CockpitRules.admitCue("slShift", L.LOST, framesExpected = true))
        assertFalse(CockpitRules.admitCue("slReadyStrong", L.LOST, framesExpected = true))
        assertFalse(CockpitRules.admitCue("street", L.LOST, framesExpected = true))
        assertTrue(CockpitRules.admitCue("critical", L.LOST, framesExpected = true))
        assertTrue(CockpitRules.admitCue("knock", L.LOST, framesExpected = true))
        assertTrue(CockpitRules.admitCue("slShift", L.LIVE, framesExpected = true))
        assertTrue("nothing listening for frames: CueGate's age check decides", CockpitRules.admitCue("slShift", L.LOST, framesExpected = false))
        assertFalse("RPM STALE pauses shift cues too", CockpitRules.admitCue("slShift", L.LIVE, framesExpected = true, rpmStale = true))
        assertTrue("…but never safety alerts", CockpitRules.admitCue("heat", L.LIVE, framesExpected = true, rpmStale = true))
    }

    // ---- the face ----
    private fun inp(stage: ShiftStage = ShiftStage.OFF, rpm: Double? = 5000.0, gear: Int? = 3, link: CockpitRules.Link = L.LIVE, critical: CriticalAlert? = null,
                    ambient: Boolean = false, demo: Boolean = false, quality: String? = null, bookmark: BookmarkMark = BookmarkMark.NONE, rpmStale: Boolean = false) =
        CockpitIn(link, demo, ambient, rpm, gear, 6400.0, stage, 0.5, if (gear != null && gear > 0) gear + 1 else null, quality, critical, bookmark, rpmStale)

    @Test fun gearIsADashWhenUnknownAndPositionsStayFixed() {
        assertEquals("—", CockpitCore.gearLabel(null))
        assertEquals("N", CockpitCore.gearLabel(0)); assertEquals("R", CockpitCore.gearLabel(-1)); assertEquals("4", CockpitCore.gearLabel(4))
        val v = CockpitCore.view(inp(gear = null))
        assertEquals("—", v.center); assertEquals("5,000", v.sub)
        assertEquals(CockpitCore.SEGMENTS, v.segments)
    }

    @Test fun approachFillsTheRingAndShowsRpmRemaining() {
        val v = CockpitCore.view(inp(ShiftStage.APPROACH, rpm = 5200.0))
        assertEquals(CockpitState.APPROACH, v.state)
        assertEquals("1,200 TO SHIFT", v.sub)
        assertEquals(ShiftLightCore.litSegments(5200 / 6400.0, CockpitCore.SEGMENTS), v.lit)
        assertEquals("3", v.center)
    }

    @Test fun readyIsAmberWithAShortCueShiftIsSteadyHighContrast() {
        val r = CockpitCore.view(inp(ShiftStage.READY, rpm = 6100.0))
        assertEquals(Tone.AMBER, r.ringTone); assertEquals("300 RPM", r.sub); assertEquals(r.segments, r.lit)
        val s = CockpitCore.view(inp(ShiftStage.SHIFT, rpm = 6400.0))
        assertEquals("↑ 4TH", s.center); assertTrue(s.prompt); assertTrue(s.ringThick); assertEquals(1f, s.ringAlpha)
        assertEquals("Shift Now is solid Z-Yellow, not the white of Approach or the amber of Ready", Tone.YELLOW, s.ringTone)
        assertEquals(Tone.WHITE, s.centerTone); assertEquals(Tone.WHITE, s.subTone)
        assertEquals(Tone.WHITE, CockpitCore.view(inp(ShiftStage.APPROACH)).ringTone)
        val o = CockpitCore.view(inp(ShiftStage.OVER_REV, rpm = 6700.0))
        assertEquals(Tone.RED, o.ringTone); assertEquals("OVER-REV", o.label); assertEquals("6,700", o.sub)
        val p = CockpitCore.view(inp(ShiftStage.POST, gear = 4, quality = "good"))
        assertEquals("ON TARGET", p.label); assertEquals(Tone.TEAL, p.ringTone)
        assertEquals("gear change only, no judgement", "SHIFT CONFIRMED", CockpitCore.view(inp(ShiftStage.POST, gear = 4, quality = null)).label)
    }

    @Test fun rpmStaleIsNotLinkLost() {
        val v = CockpitCore.view(inp(ShiftStage.SHIFT, rpmStale = true))
        assertEquals(CockpitState.RPM_STALE, v.state); assertEquals("RPM STALE", v.sub); assertEquals("SHIFT CUES PAUSED", v.label)
        assertEquals("3", v.center); assertTrue(v.ringAlpha < 0.5f); assertEquals(Tone.AMBER, v.linkTone)
        assertEquals(Tone.GREEN, CockpitCore.view(inp()).linkTone)
    }

    @Test fun bookmarkConfirmationSaysWhereItIs() {
        assertEquals("BOOKMARKED", CockpitCore.view(inp(bookmark = BookmarkMark.SENT)).label)
        val lost = CockpitCore.view(inp(link = L.LOST, bookmark = BookmarkMark.PENDING))
        assertEquals("SAVED ON WATCH · PENDING SYNC", lost.label); assertEquals("LINK LOST", lost.sub)
        assertEquals("SHIFT CUES PAUSED", CockpitCore.view(inp(link = L.LOST)).label)
        val tap = HapticWaves.WAVES.getValue("bookmark")
        HapticWaves.WAVES.filter { (k, w) -> w.priority == Priority.SHIFT && k != "bookmark" }.forEach { (k, w) ->
            assertTrue("bookmark tap is shorter and lighter than $k", tap.durationMs < w.timings.filterIndexed { i, _ -> i % 2 == 1 }.max() && tap.amps.max() < w.amps.max())
        }
    }

    @Test fun linkLostDimsTheRingAndHidesStaleNumbers() {
        val v = CockpitCore.view(inp(ShiftStage.SHIFT, link = L.LOST))
        assertEquals(CockpitState.LINK_LOST, v.state)
        assertEquals("LINK LOST", v.sub); assertEquals("—", v.center); assertTrue(v.ringAlpha < 0.5f); assertEquals(Tone.RED, v.linkTone)
    }

    @Test fun criticalAlertsHaveTheirOwnStateAndBeatShiftCues() {
        val v = CockpitCore.view(inp(ShiftStage.SHIFT, critical = CriticalAlert("COOLANT TEMP", "230°F")))
        assertEquals(CockpitState.CRITICAL, v.state); assertEquals("COOLANT TEMP", v.label); assertEquals("230°F", v.sub); assertEquals(Tone.RED, v.ringTone)
    }

    private fun frame(coolC: Double? = 90.0, oilC: Double? = 100.0, coolAge: Long? = 2_000, oilAge: Long? = 2_000, imperial: Boolean = true) =
        TelemetryFrame(rpm = 3000.0, gear = 3, kph = 60.0, oilC = oilC, coolC = coolC, iatC = 30.0, boostKpa = null, peakBoostKpa = null, target = 6400.0, pre = null,
            eff = null, mode = "auto", drive = "", push = 0, imperial = imperial, receivedAt = 0, coolAge = coolAge, oilAge = oilAge)

    @Test fun criticalFaceNeedsAFreshVerifiedReadingOverItsLimit() {
        val w = CriticalWatch()
        assertNull("normal temps", w.update(L.LIVE, frame()))
        assertEquals(CriticalAlert("COOLANT TEMP", "230°F"), w.update(L.LIVE, frame(coolC = 110.0)))
        assertEquals("hysteresis: stays until 3 °C under", "COOLANT TEMP", w.update(L.LIVE, frame(coolC = 105.0))?.label)
        assertNull(w.update(L.LIVE, frame(coolC = 103.0)))
        assertEquals("oil beats coolant", "OIL TEMP", CriticalWatch().update(L.LIVE, frame(coolC = 110.0, oilC = 120.0))?.label)
        assertEquals("metric", "120°C", CriticalWatch().update(L.LIVE, frame(oilC = 120.0, imperial = false))?.value)
        assertNull("stale reading", CriticalWatch().update(L.LIVE, frame(coolC = 110.0, coolAge = CriticalWatch.FRESH_MS + 1)))
        assertNull("older phone sends no age", CriticalWatch().update(L.LIVE, frame(coolC = 110.0, coolAge = null)))
        assertNull("link lost", CriticalWatch().update(L.LOST, frame(coolC = 110.0)))
        assertNull("no reading", CriticalWatch().update(L.LIVE, frame(coolC = null)))
    }

    @Test fun criticalFaceUsesTheGarageLimitsFromThePhone() {
        fun fr(coolC: Double? = 90.0, oilC: Double? = 100.0, coolLim: Double? = null, oilLim: Double? = null) =
            frame(coolC = coolC, oilC = oilC).copy(coolLimC = coolLim, oilLimC = oilLim)
        // Garage coolant 100 °C: 102 °C is critical on the watch, as on the phone (the old fixed 107.2 °C missed it)
        assertEquals("COOLANT TEMP", CriticalWatch().update(L.LIVE, fr(coolC = 102.0, coolLim = 100.0))?.label)
        // Garage oil 130 °C (the phone default): 125 °C is not critical any more
        assertNull(CriticalWatch().update(L.LIVE, fr(oilC = 125.0, oilLim = 130.0)))
        assertEquals("OIL TEMP", CriticalWatch().update(L.LIVE, fr(oilC = 131.0, oilLim = 130.0))?.label)
        // over = strictly above, like the phone banner
        assertNull(CriticalWatch().update(L.LIVE, fr(oilC = 130.0, oilLim = 130.0)))
        // older phone (no limits) or garbage: safe defaults; absurd limits are clamped so the alert can't be switched off
        assertEquals(CriticalWatch.COOLANT_C, CriticalWatch.coolLimit(fr()), 0.0)
        assertEquals(CriticalWatch.OIL_C, CriticalWatch.oilLimit(fr(oilLim = Double.NaN)), 0.0)
        assertEquals(CriticalWatch.OIL_MAX_C, CriticalWatch.oilLimit(fr(oilLim = 400.0)), 0.0)
        assertEquals(CriticalWatch.COOL_MIN_C, CriticalWatch.coolLimit(fr(coolLim = 10.0)), 0.0)
        assertEquals(CriticalWatch.COOLANT_C, CriticalWatch.coolLimit(null), 0.0)
        // the limits arrive in the frame JSON
        val parsed = TelemetryFrame.parse("{\"rpm\":3000,\"coolLimC\":101.5,\"oilLimC\":128}")!!
        assertEquals(101.5, parsed.coolLimC!!, 0.0); assertEquals(128.0, parsed.oilLimC!!, 0.0)
        assertNull(TelemetryFrame.parse("{\"rpm\":3000}")!!.oilLimC)
    }

    @Test fun ambientKeepsRingAndGearDropsDetail() {
        val v = CockpitCore.view(inp(ShiftStage.APPROACH, ambient = true))
        assertEquals("", v.sub); assertEquals("3", v.center); assertTrue(v.lit > 0)
        assertEquals("LINK LOST", CockpitCore.view(inp(link = L.LOST, ambient = true)).sub)
    }

    @Test fun demoIsLabelled() { assertEquals("DEMO", CockpitCore.view(inp(demo = true)).badge); assertNull(CockpitCore.view(inp()).badge) }

    // ---- Test Haptics: Ready, Shift Now, Urgent tell apart with eyes closed, even without amplitude control ----
    @Test fun readyShiftAndUrgentDifferByTimingAlone() {
        val w = HapticWaves.WAVES
        fun pulses(x: Wave) = x.timings.filterIndexed { i, _ -> i % 2 == 1 }
        listOf("standard", "strong").forEach { p ->
            val ready = w.getValue(HapticWaves.forPreset("slReady", p)); val shift = w.getValue(HapticWaves.forPreset("slShift", p))
            assertTrue("$p: Get Ready has 2 pulses", pulses(ready).size == 2)
            assertTrue("$p: Shift Now has 1 pulse", pulses(shift).size == 1)
            assertTrue("$p: Shift Now pulse at least 2.5x Get Ready's", pulses(shift).max() >= 2.5 * pulses(ready).max())
        }
        val urgent = w.getValue(HapticSamples.URGENT)
        assertTrue("Urgent = rapid burst of 4+ short pulses", pulses(urgent).size >= 4 && pulses(urgent).all { it <= 40 })
        assertEquals(listOf("slReady", "slShift", HapticSamples.URGENT), HapticSamples.SAMPLES.map { it.second })
    }

    // ---- bookmark clock ----
    @Test fun bookmarkTimeIsOnlyCorrectedForARealClockDifference() {
        val c = BookmarkClock()
        assertEquals(5_000, c.phoneTime(5_000))
        c.frame(10_060, 10_000); c.frame(10_310, 10_250) // same clocks, 60 ms latency
        assertEquals(60L, c.skewMs); assertEquals("latency only: unchanged", 20_000, c.phoneTime(20_000))
        val d = BookmarkClock()
        d.frame(12_100, 10_000); d.frame(12_350, 10_300) // watch 2 s ahead
        assertEquals(2_050L, d.skewMs); assertEquals(17_950, d.phoneTime(20_000))
    }

    @Test fun cueAgeUsesTheClockOffset() {
        // Dec 17: watch clock ~2.6 s ahead of the phone; every cue looked 2.6 s old and was dropped as stale
        val c = BookmarkClock()
        assertEquals("no frames yet: unchanged", 10_000, c.watchTime(10_000))
        c.frame(12_640, 10_000); c.frame(12_900, 10_250)
        assertEquals(2_640L, c.skewMs)
        val g = CueGate()
        assertTrue("fresh cue passes once the offset is applied", g.admit("s", 1, c.watchTime(20_000), 22_700))
        assertFalse("a cue really queued for 3 s is still stale", g.admit("s", 2, c.watchTime(20_000), 25_700))
        val seeded = BookmarkClock().apply { seeded = 2_600L }
        assertEquals("saved offset until the first frame", 12_600, seeded.watchTime(10_000))
        assertEquals("latency only: unchanged", 10_000, BookmarkClock().apply { frame(10_080, 10_000) }.watchTime(10_000))
    }

    @Test fun cuesCorrectTheClockWhenNoFramesArrive() {
        // Dec 20: watch app closed (background listener only, no frames); every cue "2.5 s late", dropped as stale
        val c = BookmarkClock()
        c.cue(12_520, 10_000)
        assertEquals("one cue alone can't set the offset (it may really be queued)", 10_000, c.watchTime(10_000))
        c.cue(15_530, 13_000); c.cue(18_510, 16_000)
        assertEquals(2_510L, c.skewMs)
        val g = CueGate()
        assertTrue("on-time cue passes", g.admit("s", 1, c.watchTime(20_000), 22_560))
        assertFalse("a cue queued 3 s more is still stale", g.admit("s", 2, c.watchTime(20_000), 25_600))
        c.frame(10_040, 10_000)
        assertEquals("frames win over cues", 40L, c.skewMs)
    }

    // ---- parked recap ----
    @Test fun recapCountsShiftsAndPicksOneTimestampedHighlight() {
        val tr = DriveTracker(0, demo = false)
        var t = 0L
        fun g(gear: Int?, ms: Long = 250) { t += ms; tr.frame(t, gear, true) }
        g(1); g(1); g(null); g(2)                      // 1→2, rated late (quality before the frame)
        tr.quality(t - 100, "late")
        g(2, 5_000); g(3); tr.quality(t + 50, "good")   // 2→3 on the light
        val goodAt = t
        g(3, 5_000); g(4); tr.quality(t + 10, "good")  // 3→4 also good, later
        g(4, 60_000)
        tr.bookmark()
        val r = tr.end(t + 1_000)!!
        assertEquals(3, r.shifts); assertEquals(1, r.bookmarks)
        assertEquals(ShiftHighlight(goodAt, 2, 3, "good"), r.highlight)
        assertNull("no calibration: no wrist line", r.wristChecked)
        assertEquals(r, DriveRecap.fromJson(r.toJson()))
        assertNull("a blip with no shifts is no drive", DriveTracker(0, false).end(20_000))
    }

    @Test fun recapCarriesWristAgreementWhenCalibrated() {
        val tr = DriveTracker(0, demo = false).apply { calibrated = true }
        tr.frame(1_000, 2, true); tr.wristThrow(2_800, "3", true); tr.frame(3_000, 3, true)
        tr.wristThrow(9_000, null, true) // steering
        val r = tr.end(70_000)!!
        assertEquals(1, r.wristAgree); assertEquals(1, r.wristChecked)
        assertEquals(1, tr.agreement.stats["falsePositive"])
    }

    // ---- Demo Drive: Ready, Shift Now, Post-Shift, Link Lost; no stale buzz on reconnect ----
    @Test fun demoRunsTheWholeSequenceThroughTheRealCuePath() {
        val steps = DemoScript.build()
        val stages = steps.mapNotNull { it.frame?.out?.stage }.toSet()
        assertTrue("$stages", stages.containsAll(listOf(ShiftStage.APPROACH, ShiftStage.READY, ShiftStage.SHIFT, ShiftStage.POST)))
        val gate = CueGate()
        var lastFrame: Long? = null
        val played = ArrayList<String>(); val dropped = ArrayList<String>()
        var lostMs = 0L
        for (s in steps) {
            if (s.frame != null) lastFrame = s.atMs
            val link = CockpitRules.link(s.atMs, lastFrame, -1)
            if (link == L.LOST) lostMs += DemoScript.STEP_MS
            for (c in s.cues) {
                if (!gate.admit("demo", c.seq, c.sentAtMs, s.atMs)) { dropped += "${c.kind}:${gate.lastDrop}"; continue }
                if (!CockpitRules.admitCue(c.kind, link, framesExpected = true)) { dropped += "${c.kind}:linkLost"; continue }
                played += c.kind
            }
        }
        assertEquals(listOf("slReady", "slShift", "slPost", "slReady", "slPost"), played)
        assertEquals(listOf("slShift:linkLost", "slOver:stale", "slReady:dup"), dropped)
        assertTrue("link lost shown for ~2.5 s+: $lostMs", lostMs >= 2_000)
        assertEquals("first Post-Shift is on the light", "good", steps.first { it.frame?.out?.stage == ShiftStage.POST }.frame!!.out.quality)
        val r = steps.zipWithNext().first { (a, b) -> a.cues.any { it.kind == "slReady" } && b.atMs > a.atMs }.let { (a, _) -> a.atMs }
        val sh = steps.first { st -> st.cues.any { it.kind == "slShift" } }.atMs
        assertTrue("Get Ready to Shift Now ≥ 0.5 s, so they don't blur: ${sh - r} ms", sh - r >= 500)
        assertNotNull(steps.last().caption)
    }

    // ---- parked: Watch Solo sync status ----
    @Test fun soloStatusSaysWaitingUntilThePhoneConfirms() {
        assertNull(SoloStatus.line(0, null))
        val w = SoloStatus.line(2, "Sent abc12 to phone")!!
        assertTrue(w.waiting)
        assertEquals("2 watch trips saved · waiting for the phone", w.text)
        assertEquals("1 watch trip saved · waiting for the phone", SoloStatus.line(1, null)!!.text)
        val done = SoloStatus.line(0, "Trip saved on phone")!!
        assertFalse(done.waiting)
        assertEquals("Trip saved on phone", done.text)
    }
}
