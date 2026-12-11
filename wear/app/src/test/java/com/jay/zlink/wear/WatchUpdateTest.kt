package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Watch-side update rules: which pushed builds are accepted, file naming, and the re-prompt guard. */
class WatchUpdateTest {
    @Test fun buildComesFromTheChannelPath() {
        assertEquals(61L, WatchUpdate.buildFromPath("/zlink/update_apk/61"))
        assertNull(WatchUpdate.buildFromPath("/zlink/solo_trip/61"))
        assertNull(WatchUpdate.buildFromPath("/zlink/update_apk/../../x"))
    }

    @Test fun onlyNewerBuildsAreAccepted() {
        assertTrue(WatchUpdate.shouldAccept(61, 60))
        assertFalse(WatchUpdate.shouldAccept(60, 60))
        assertFalse(WatchUpdate.shouldAccept(59, 60))
        assertFalse(WatchUpdate.shouldAccept(null, 60))
    }

    @Test fun savedFileNamesRoundTrip() {
        assertEquals(61L, WatchUpdate.buildFromName("zlink-wear-61.apk"))
        assertNull(WatchUpdate.buildFromName("zlink-wear-61.apk.part"))
        assertNull(WatchUpdate.buildFromName("other.apk"))
    }

    @Test fun promptsAtMostEveryTenMinutesPerBuild() {
        val now = 1_000_000_000L
        assertTrue(WatchUpdate.shouldPrompt(61, null, now))
        assertFalse(WatchUpdate.shouldPrompt(61, 61L to now - 60_000, now))
        assertTrue(WatchUpdate.shouldPrompt(61, 61L to now - 11 * 60_000, now))
        assertTrue(WatchUpdate.shouldPrompt(62, 61L to now - 60_000, now)) // a newer build asks again right away
    }
}
