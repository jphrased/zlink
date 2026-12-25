package com.jay.zlink.wear

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Phone-guided calibration link (CalibRemote): commands in, state out, throttle. Mirrors test/calibwizard.test.ts. */
class CalibRemoteTest {
    @Test fun commandsFromThePhone() {
        assertEquals(CalibRemote.Cmd("c1", "go"), CalibRemote.parseCmd("""{"sid":"c1","cmd":"go","t":1}"""))
        assertEquals("retry", CalibRemote.parseCmd("""{"sid":"c1","cmd":"retry"}""")?.cmd)
        assertNull("unknown command", CalibRemote.parseCmd("""{"sid":"c1","cmd":"format"}"""))
        assertNull("no session", CalibRemote.parseCmd("""{"cmd":"go"}"""))
        assertNull("garbage", CalibRemote.parseCmd("not json"))
    }

    @Test fun gearsArePickedOnThePhone() {
        assertEquals(CalibRemote.Cmd("c1", "pick", "3"), CalibRemote.parseCmd("""{"sid":"c1","cmd":"pick","key":"3"}"""))
        assertEquals("R", CalibRemote.parseCmd("""{"sid":"c1","cmd":"pick","key":"R"}""")?.key)
        assertNull("no gear", CalibRemote.parseCmd("""{"sid":"c1","cmd":"pick"}"""))
        assertNull("no such gear", CalibRemote.parseCmd("""{"sid":"c1","cmd":"pick","key":"7"}"""))
        assertEquals(listOf(1, 2, 1), listOf(0, 1, 2).map { CalibRemote.nextPass(it) })
    }

    @Test fun messageNumbersKeepRisingAfterAWatchRestart() {
        var s = 0L
        repeat(5) { val n = CalibRemote.nextSeq(s, 1_000L); assertTrue(n > s); s = n } // same millisecond
        assertTrue("restarted watch app", CalibRemote.nextSeq(0L, 60_000L) > s)
    }

    @Test fun guidedRequestCarriesTheSession() {
        assertEquals("c9", CalibRemote.guidedSid("""{"t":1,"guided":true,"sid":"c9"}"""))
        assertNull("plain open request (older phone build)", CalibRemote.guidedSid("""{"t":1}"""))
    }

    @Test fun stateHasWhatThePhoneShows() {
        val o = CalibRemote.state("c1", 4L, "capturing", "3", 2, "3RD", 11, 16, "hold still", 0.456f, null, listOf("3rd and 4th look alike"),
            listOf("3", "4"), false, listOf("N:1", "1:1", "N:2"), false, null, 2, true, 1000L)
        val j = JSONObject(o.toString())
        assertEquals("c1", j.getString("sid")); assertEquals(4, j.getInt("seq")); assertEquals("capturing", j.getString("phase"))
        assertEquals("3", j.getJSONObject("step").getString("key")); assertEquals(2, j.getJSONObject("step").getInt("pass"))
        assertEquals(0.46, j.getDouble("progress"), 1e-9)
        assertTrue(j.isNull("message")); assertTrue(j.isNull("savedVersion")); assertEquals(2, j.getInt("prevVersion"))
        assertEquals(3, j.getJSONArray("done").length()); assertTrue(j.getBoolean("parked"))
        assertTrue("tells the phone it takes gear picks", j.getBoolean("pick")); assertFalse(j.getBoolean("canReview"))
    }

    @Test fun throttleSendsChangesAndAHeartbeat() {
        assertTrue(CalibRemote.shouldSend(null, "a", 0f, 0f, 0, 0))
        assertFalse(CalibRemote.shouldSend("a", "a", 0.30f, 0.35f, 1_000, 1_500))
        assertTrue("progress moved a tenth", CalibRemote.shouldSend("a", "a", 0.30f, 0.41f, 1_000, 1_500))
        assertTrue("phase changed", CalibRemote.shouldSend("a", "b", 0.3f, 0.3f, 1_000, 1_100))
        assertTrue("heartbeat", CalibRemote.shouldSend("a", "a", 0.3f, 0.3f, 1_000, 3_000))
    }
}
