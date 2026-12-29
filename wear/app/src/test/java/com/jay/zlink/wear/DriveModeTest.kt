package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DriveModeTest {
    @Test fun phoneModesHaveTheSameNamesAsOnThePhone() {
        assertEquals("AUTO", DriveMode.label("auto"))
        assertEquals("AUTO · DAILY", DriveMode.label("auto-daily"))
        assertEquals("AUTO · BACKROAD", DriveMode.label("auto-backroad"))
        assertEquals("AUTO · SPIRITED", DriveMode.label("auto-spirited"))
        assertEquals("CIRCUIT", DriveMode.label("circuit"))
    }

    @Test fun autoStaysAutoWhateverItIsUsingNow() {
        assertEquals("auto", DriveMode.base("auto-backroad"))
        assertEquals("drag", DriveMode.base("drag"))
    }

    @Test fun demoAndOlderPhonesAreNotADrivingMode() {
        for (d in listOf(null, "", "demo", "track")) { assertNull(DriveMode.base(d)); assertNull(DriveMode.label(d)); assertNull(DriveMode.launches(d)) }
    }

    @Test fun launchTimerBelongsToCircuitAndDrag() {
        assertEquals(listOf(false, false, false, false, true, true), listOf("auto", "daily", "spirited", "backroad", "circuit", "drag").map { DriveMode.launches(it) })
    }
}
