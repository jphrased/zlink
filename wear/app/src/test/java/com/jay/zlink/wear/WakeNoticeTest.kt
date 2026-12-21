package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Full-screen intent gate for the "Calibrate shifter" notice (Android 14 USE_FULL_SCREEN_INTENT). */
class WakeNoticeTest {
    @Test fun android14Granted() {
        assertTrue(WakeNotice.fullScreenAllowed(34) { true })
        assertTrue(WakeNotice.fullScreenAllowed(35) { true })
    }

    @Test fun android14Denied() {
        assertFalse(WakeNotice.fullScreenAllowed(34) { false })
        assertFalse(WakeNotice.fullScreenAllowed(36) { false })
    }

    @Test fun legacyNeverAsks() {
        var asked = 0
        for (sdk in 30..33) assertTrue(WakeNotice.fullScreenAllowed(sdk) { asked++; false })
        assertEquals(0, asked)
    }

    @Test fun failingCheckCountsAsDenied() {
        assertFalse(WakeNotice.fullScreenAllowed(34) { throw SecurityException("no") })
        assertFalse(WakeNotice.fullScreenAllowed(34) { throw IllegalStateException("binder") })
    }
}
