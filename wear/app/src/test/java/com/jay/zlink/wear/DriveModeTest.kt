package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DriveModeTest {
    @Test fun phoneModesHaveTheSameNamesAsOnThePhone() {
        assertEquals("AUTO", DriveMode.label("auto"))
        assertEquals("AUTO · DAILY", DriveMode.label("auto-daily"))
        assertEquals("AUTO · BACKROAD", DriveMode.label("auto-backroad"))
        assertEquals("CIRCUIT", DriveMode.label("circuit"))
    }

    @Test fun autoStaysAutoWhateverItIsUsingNow() {
        assertEquals("auto", DriveMode.base("auto-backroad"))
        assertEquals("drag", DriveMode.base("drag"))
    }

    @Test fun demoAndOlderPhonesAreNotADrivingMode() {
        for (d in listOf(null, "", "demo", "spirited")) { assertNull(DriveMode.base(d)); assertNull(DriveMode.label(d)); assertNull(DriveMode.launches(d)) }
    }

    @Test fun launchTimerBelongsToCircuitAndDrag() {
        assertEquals(listOf(false, false, false, true, true), listOf("auto", "daily", "backroad", "circuit", "drag").map { DriveMode.launches(it) })
    }
}
