package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HapticWavesTest {
    @Test fun everyWaveformIsValid() {
        val bad = HapticWaves.WAVES.mapValues { HapticPolicy.problems(it.value) }.filterValues { it.isNotEmpty() }
        assertTrue("invalid waveforms: $bad", bad.isEmpty())
        assertEquals(17, HapticWaves.WAVES.size)
    }

    @Test fun safetyCuesOutrankShiftCues() {
        listOf("heat", "knock", "critical").forEach { assertEquals(it, Priority.SAFETY, HapticWaves.WAVES.getValue(it).priority) }
        listOf("street", "spiritedPre", "spiritedShift", "track").forEach { assertEquals(it, Priority.SHIFT, HapticWaves.WAVES.getValue(it).priority) }
    }

    @Test fun safetyPreemptsAShiftTickThatIsStillPlaying() {
        val p = HapticPolicy()
        val track = HapticWaves.WAVES.getValue("track") // 230 ms
        assertTrue(p.admit("track", track, 1_000))
        assertTrue("knock must cut off the shift tick", p.admit("knock", HapticWaves.WAVES.getValue("knock"), 1_050))
    }

    @Test fun aShiftTickArrivingDuringASafetyAlertIsDropped() {
        val p = HapticPolicy()
        assertTrue(p.admit("heat", HapticWaves.WAVES.getValue("heat"), 1_000)) // 660 ms
        assertFalse(p.admit("spiritedShift", HapticWaves.WAVES.getValue("spiritedShift"), 1_300))
        assertTrue("after the alert ends shift cues play again", p.admit("spiritedShift", HapticWaves.WAVES.getValue("spiritedShift"), 1_700))
    }

    @Test fun minimumGapsHoldOnTheWatchToo() {
        val p = HapticPolicy()
        val heat = HapticWaves.WAVES.getValue("heat")
        assertTrue(p.admit("heat", heat, 10_000))
        assertFalse(p.admit("heat", heat, 10_000 + 89_000))
        assertTrue(p.admit("heat", heat, 10_000 + 90_000))
        val warm = HapticWaves.WAVES.getValue("warmup")
        assertTrue(p.admit("warmup", warm, 500_000))
        assertFalse(p.admit("warmup", warm, 530_000))
    }

    @Test fun equalPriorityReplacesTheCurrentCue() {
        val p = HapticPolicy()
        assertTrue(p.admit("spiritedPre", HapticWaves.WAVES.getValue("spiritedPre"), 0))
        assertTrue(p.admit("spiritedShift", HapticWaves.WAVES.getValue("spiritedShift"), 50))
    }
}
