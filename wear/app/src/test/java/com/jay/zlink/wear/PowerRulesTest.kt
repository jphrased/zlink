package com.jay.zlink.wear

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PowerRulesTest {
    @Test fun motionSensorsRestOnlyOnACarDriveWithoutCalibration() {
        assertFalse(PowerRules.motionNeeded(linked = true, carRpm = true, calibrated = false))
        assertTrue(PowerRules.motionNeeded(linked = true, carRpm = true, calibrated = true))
        assertTrue(PowerRules.motionNeeded(linked = true, carRpm = false, calibrated = false)) // phone-only: throws confirm shifts
        assertTrue(PowerRules.motionNeeded(linked = false, carRpm = false, calibrated = false)) // watch alone
    }

    @Test fun oneHeartRateReaderAndNeverNone() {
        val t = 1_000_000L
        assertTrue(PowerRules.screenHeartRateNeeded(sessionRunning = false, now = t, sessionHrAt = t))
        assertFalse(PowerRules.screenHeartRateNeeded(sessionRunning = true, now = t, sessionHrAt = t - 1_000))
        assertTrue(PowerRules.screenHeartRateNeeded(sessionRunning = true, now = t, sessionHrAt = t - 21_000)) // its sensor went quiet
        assertTrue(PowerRules.screenHeartRateNeeded(sessionRunning = true, now = t, sessionHrAt = 0L)) // never read anything
    }

    @Test fun watchOnlyModeEndsWhenClosedAndStill() {
        val t = 10_000_000L
        assertTrue(PowerRules.soloIdle(onScreen = false, recording = false, now = t, lastBusyAt = t - 601_000))
        assertFalse(PowerRules.soloIdle(onScreen = false, recording = false, now = t, lastBusyAt = t - 599_000))
        assertFalse(PowerRules.soloIdle(onScreen = true, recording = false, now = t, lastBusyAt = 0L))
        assertFalse(PowerRules.soloIdle(onScreen = false, recording = true, now = t, lastBusyAt = 0L))
    }
}
