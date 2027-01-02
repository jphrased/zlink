package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** ZLink comes back after the music player covered a drive, but doesn't fight Jay for the screen. */
class StayOnTopTest {
    @Test fun comesBackAfterEverySong() {
        val r = ReturnRule()
        var t = 0L
        repeat(10) {
            assertEquals(ReturnRule.BACK_MS, r.left(t))
            assertTrue(r.due())
            r.shown(t + 4_500, ours = true)
            assertFalse(r.due())
            t += 180_000
        }
        assertFalse(r.givenUp)
    }

    @Test fun leavingTwiceRightAwayMeansStayAway() {
        val r = ReturnRule()
        r.left(0); r.shown(4_500, true)
        assertEquals(ReturnRule.BACK_MS, r.left(8_000)); r.shown(12_500, true)
        assertNull(r.left(15_000))
        assertNull(r.left(500_000))
        assertFalse(r.due())
    }

    @Test fun openingItByHandOrANewDriveStartsOver() {
        val r = ReturnRule()
        fun giveUp() { r.left(0); r.shown(1, true); r.left(2); r.shown(3, true); r.left(4) }
        giveUp(); assertTrue(r.givenUp)
        r.shown(10, ours = false)
        assertEquals(ReturnRule.BACK_MS, r.left(20))
        giveUp(); r.newDrive()
        assertEquals(ReturnRule.BACK_MS, r.left(30))
    }

    @Test fun nothingHappensWhenItIsAlreadyBack() {
        val r = ReturnRule()
        r.left(0); r.shown(1_000, ours = false)
        assertFalse(r.due())
    }

    @Test fun aScreenGoingDarkIsNotLeaving() {
        val r = ReturnRule()
        var t = 0L
        repeat(4) { // brought back, then the wrist goes down a few seconds later
            assertEquals(ReturnRule.BACK_MS, r.left(t, asleep = true)); t += 5_000
            r.shown(t, ours = true); t += 5_000
        }
        assertFalse(r.givenUp)
    }
}
