package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchVitalsTest {
    @Test fun batteryIsLoggedFirstThenOnlyWhenItMatters() {
        val v = WatchVitals()
        assertEquals(listOf("battery 34 %, power saving off"), v.tick(0, 34, false, true, 100))
        assertTrue(v.tick(5_000, 30, false, true, 100).isEmpty())
        assertEquals(listOf("battery 20 %, power saving off"), v.tick(10_000, 20, false, true, 100))
        assertTrue(v.tick(15_000, 17, false, true, 100).isEmpty())
        assertEquals(listOf("battery 15 %, power saving ON"), v.tick(20_000, 15, true, true, 100))
        assertEquals(listOf("battery 15 %, power saving off"), v.tick(25_000, 15, false, true, 100))
    }

    @Test fun everyFivePercentIsLogged() {
        val v = WatchVitals()
        v.tick(0, 83, false, true, 100)
        assertTrue(v.tick(5_000, 79, false, true, 100).isEmpty())
        assertEquals(listOf("battery 78 %, power saving off"), v.tick(10_000, 78, false, true, 100))
    }

    @Test fun aFrozenWatchSaysHowLongAndWithWhatBattery() {
        val v = WatchVitals()
        v.tick(0, 14, true, false, 100)
        assertTrue(v.tick(6_000, 14, true, false, 100).isEmpty())
        assertEquals(listOf("watch was frozen or asleep for 31 s (ZLink not on screen, battery 14 %, power saving ON)"), v.tick(37_000, 14, true, false, 100))
    }

    @Test fun missingNumbersAreLoggedOnceEachWay() {
        val v = WatchVitals()
        v.tick(0, 80, false, true, null)
        assertEquals(listOf("no numbers from the phone for 9 s (battery 80 %, power saving off)"), v.tick(5_000, 80, false, true, 9_000))
        assertTrue(v.tick(10_000, 80, false, true, 14_000).isEmpty())
        assertEquals(listOf("numbers from the phone are back"), v.tick(15_000, 80, false, true, 200))
    }
}
