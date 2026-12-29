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

    // ---- picked on the watch (ModePick) ----
    @Test fun oldNewsFromThePhoneDoesNotUndoAPick() {
        val p = ModePick()
        p.pick("backroad", 1000)
        p.delivered(p.pending!!, 1100)
        assertEquals(false, p.phoneSays("auto", at = 500, now = 1200)) // handshake push, changed before the pick
        assertEquals(false, p.phoneSays("auto", at = null, now = 60_000)) // frames; this phone answers picks
        assertEquals(true, p.phoneSays("backroad", at = 1000, now = 61_000))
        assertNull(p.pending)
        assertEquals(true, p.phoneSays("daily", at = 70_000, now = 70_000)) // changed on the phone later: follow
    }

    @Test fun aNewerPickOnThePhoneWins() {
        val p = ModePick()
        p.pick("drag", 1000)
        assertEquals(true, p.phoneSays("circuit", at = 2000, now = 2100))
        assertNull(p.pending)
    }

    @Test fun aRefusalEndsTheAsking() {
        val p = ModePick()
        p.pick("drag", 1000)
        assertEquals(false, p.phoneSays("auto", at = 0, now = 1100, re = 900)) // answer to an earlier pick
        assertEquals(true, p.phoneSays("auto", at = 0, now = 1200, re = 1000))
        assertNull(p.pending)
    }

    @Test fun anOlderPhoneThatIgnoresPicksIsFollowedAgain() {
        val p = ModePick()
        p.pick("drag", 1000)
        assertEquals(false, p.phoneSays("auto", at = null, now = 90_000)) // never delivered: still waiting
        p.delivered(p.pending!!, 90_000)
        assertEquals(false, p.phoneSays("auto", at = null, now = 94_000))
        assertEquals(true, p.phoneSays("auto", at = null, now = 95_001))
    }
}
