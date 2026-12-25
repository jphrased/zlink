package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

/**
 * v1.0 in-car test build: cue de-dupe (CueGate), haptic presets, the session log, and the shifter
 * calibration helpers (stillness check, nearest gate).
 */
class InCarTest {
    // ---- CueGate: each shift cue plays once; duplicates and stale ones are dropped ----
    @Test fun cueGatePlaysEachCueOnce() {
        val g = CueGate()
        assertTrue(g.admit("s1", 1, 10_000, 10_050))
        assertFalse("duplicate", g.admit("s1", 1, 10_000, 10_060)); assertEquals("dup", g.lastDrop)
        assertTrue(g.admit("s1", 2, 11_000, 11_040))
        assertFalse("out of order (replayed after reconnect)", g.admit("s1", 1, 10_000, 11_100))
    }

    @Test fun cueGateDropsStaleCuesQueuedOverAReconnect() {
        val g = CueGate()
        assertFalse(g.admit("s1", 5, 20_000, 20_000 + ShiftLightConfig.CUE_MAX_AGE_MS + 1)); assertEquals("stale", g.lastDrop)
        assertTrue("the next fresh one plays", g.admit("s1", 6, 30_000, 30_100))
    }

    @Test fun cueGateResetsForANewPhoneSessionAndPassesOldPhones() {
        val g = CueGate()
        assertTrue(g.admit("s1", 40, 1_000, 1_010))
        assertTrue("new session starts counting again", g.admit("s2", 1, 2_000, 2_010))
        assertTrue("old phone app sends no sid", g.admit(null, -1, 0, 99_999))
    }

    // ---- presets ----
    @Test fun presetsMapTheShiftCuesOnly() {
        assertEquals("slReady", HapticWaves.forPreset("slReady", "standard"))
        assertEquals("slShift", HapticWaves.forPreset("slShift", "standard"))
        assertEquals("slReadyStrong", HapticWaves.forPreset("slReady", "strong"))
        assertEquals("slShiftStrong", HapticWaves.forPreset("slShift", "strong"))
        assertEquals("slShiftTriple", HapticWaves.forPreset("slShift", "triple"))
        assertEquals("slReadyStrong", HapticWaves.forPreset("slReady", "triple"))
        assertEquals("over-rev keeps its own urgent pattern", "slOver", HapticWaves.forPreset("slOver", "triple"))
        assertEquals("knock", HapticWaves.forPreset("knock", "strong"))
        HapticWaves.PRESETS.forEach { p -> listOf("slReady", "slShift").forEach { k -> assertTrue(HapticWaves.WAVES.containsKey(HapticWaves.forPreset(k, p))) } }
    }

    @Test fun shiftCuesAreLongAndAtFullAmplitude() {
        val w = HapticWaves.WAVES
        // Jay's spec: double pulse [0,120,60,120] and sustained triple [0,220,50,220,50,300], amplitude 255
        assertEquals(listOf(0L, 120L, 60L, 120L), w.getValue("slReadyStrong").timings.toList())
        assertEquals(listOf(0L, 220L, 50L, 220L, 50L, 300L), w.getValue("slShiftTriple").timings.toList())
        listOf("slReadyStrong", "slShiftStrong", "slShiftTriple", "slShift").forEach { k -> assertTrue(k, w.getValue(k).amps.filter { it > 0 }.all { it == 255 }) }
        // Shift Now is clearly longer than Get Ready in every preset
        HapticWaves.PRESETS.forEach { p ->
            val ready = w.getValue(HapticWaves.forPreset("slReady", p)); val shift = w.getValue(HapticWaves.forPreset("slShift", p))
            val longest = { x: Wave -> x.timings.filterIndexed { i, _ -> i % 2 == 1 }.max() }
            assertTrue("$p: shift pulse longer than ready pulse", longest(shift) > longest(ready))
        }
        assertTrue(HapticWaves.fullStrength("slShiftTriple")); assertFalse(HapticWaves.fullStrength("heat"))
    }

    @Test fun aNewShiftCueReplacesAGetReadyStillPlaying() {
        val p = HapticPolicy()
        assertTrue(p.admit("slReadyStrong", HapticWaves.WAVES.getValue("slReadyStrong"), 0))
        assertTrue(p.admit("slShiftTriple", HapticWaves.WAVES.getValue("slShiftTriple"), 150))
    }

    // ---- session log ----
    @Test fun sessionLogKeepsTheLastLinesAndSendsEachOnce() {
        SessionLog.clear()
        for (i in 0 until 130) SessionLog.add("activity", "line $i", 1_000L + i * 3_000)
        assertEquals(12, SessionLog.recent(12).size)
        assertEquals("line 129", SessionLog.recent(1)[0].text)
        assertEquals(120, SessionLog.takeUnsent().size)
        assertTrue(SessionLog.takeUnsent().isEmpty())
        SessionLog.add("screen", "x", 900_000); SessionLog.add("screen", "x", 900_500) // repeat within 2 s collapses
        assertEquals(1, SessionLog.takeUnsent().size)
        SessionLog.cueReceived("slShift", 7, 120, 901_000); SessionLog.cuePlayed("slShiftStrong", 901_010)
        assertEquals("slShiftStrong", SessionLog.lastCuePlayed)
        assertTrue(SessionLog.lastCueReceived!!.contains("#7"))
    }

    // ---- shifter calibration ----
    /** A wrist pose tilted by deg about a level axis: gears are told apart by tilt, never by compass heading. */
    private fun quat(tiltDeg: Double): FloatArray { val h = Math.toRadians(tiltDeg) / 2; return floatArrayOf(cos(h).toFloat(), sin(h).toFloat(), 0f, 0f) }

    @Test fun calibrationStepsWalkTheHPattern() {
        assertEquals(listOf("N", "1", "2", "3", "4", "5", "6", "R", "WHEEL"), WristKinematicsCore.CALIB_STEPS)
    }

    @Test fun aHoldMustBeStill() {
        val still = List(75) { quat(10.0 + (it % 3) * 0.5) }
        val avg = WristKinematicsCore.averageQuaternion(still)!!
        assertTrue(WristKinematicsCore.holdSpreadDeg(still, avg) < WristKinematicsCore.HOLD_MAX_SPREAD_DEG)
        val moved = List(75) { quat(10.0 + it * 0.4) } // hand drifted 30°
        assertTrue(WristKinematicsCore.holdSpreadDeg(moved, WristKinematicsCore.averageQuaternion(moved)!!) > WristKinematicsCore.HOLD_MAX_SPREAD_DEG)
    }

    @Test fun nearestGateNeedsAClearWinner() {
        val g = mapOf("N" to quat(0.0), "1" to quat(-14.0), "2" to quat(-28.0), "3" to quat(14.0), "WHEEL" to quat(80.0))
        assertEquals("3", WristKinematicsCore.nearestGate(g, quat(13.0)))
        assertEquals("N", WristKinematicsCore.nearestGate(g, quat(1.0)))
        assertNull("between N and 3: not sure", WristKinematicsCore.nearestGate(g, quat(7.0)))
        assertNull("wheel is never a gear", WristKinematicsCore.nearestGate(g, quat(80.0)))
        assertNull("far from every gear", WristKinematicsCore.nearestGate(g, quat(-70.0)))
    }

    @Test fun neutralCountsInCalibrationConfidence() {
        val tooClose = mapOf("N" to quat(0.0), "3" to quat(2.0), "4" to quat(-20.0))
        val c = WristKinematicsCore.calibrationConfidence(tooClose)
        assertEquals(0, c.pct)
        assertTrue(c.warn!!.contains("N"))
    }
}
