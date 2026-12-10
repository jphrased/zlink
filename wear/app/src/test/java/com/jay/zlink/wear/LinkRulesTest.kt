package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkRulesTest {
    private val start = 1_000_000L
    private fun input(now: Long, ackAt: Long? = null, topo: String? = null, frameAt: Long? = null, ended: Long = 0, mode: String = "auto", solo: Boolean = false, obdAt: Long = 0) =
        LinkRules.Input(now, ackAt, topo, frameAt, ended, start, mode, solo, obdAt)

    @Test fun startsOnTheGateWhileProbing() {
        val d = LinkRules.decide(input(start + 1_000))
        assertEquals(Topology.GATE, d.topology)
        assertTrue(d.probing)
        assertFalse(d.unlocked)
    }

    @Test fun phoneRepliesAndSimIsActive_gateUnlocks() {
        val now = start + 2_000
        val d = LinkRules.decide(input(now, ackAt = now - 500, topo = "PHONE_WATCH_FUSION", frameAt = now - 200))
        assertTrue(d.linked)
        assertTrue(d.unlocked)
        assertEquals(Topology.PHONE_WATCH_FUSION, d.topology)
        assertFalse(d.startSolo)
    }

    @Test fun phoneRepliesButNoSession_linkedButGateStaysClosed() {
        val now = start + 2_000
        val d = LinkRules.decide(input(now, ackAt = now - 500, topo = "FULL_TRIO"))
        assertTrue(d.linked)
        assertFalse(d.unlocked)
        assertEquals(Topology.FULL_TRIO, d.topology)
    }

    @Test fun staleFramesNeverUnlock() {
        val now = start + 10_000
        assertFalse(LinkRules.decide(input(now, ackAt = now, frameAt = now - 3_001)).unlocked)
        assertFalse("frame from before the session ended", LinkRules.decide(input(now, ackAt = now, frameAt = now - 100, ended = now - 50)).unlocked)
    }

    @Test fun phoneSilentFor5s_autoGoesSolo() {
        assertEquals(Topology.GATE, LinkRules.decide(input(start + 4_999)).topology)
        val d = LinkRules.decide(input(start + 5_000))
        assertEquals(Topology.WATCH_STANDALONE, d.topology)
        assertTrue(d.startSolo)
    }

    @Test fun manualModeWaitsOnTheGate() {
        val d = LinkRules.decide(input(start + 60_000, mode = "manual"))
        assertEquals(Topology.GATE, d.topology)
        assertFalse(d.startSolo)
    }

    @Test fun linkDropsAfter25sWithoutKeepalive() {
        val now = start + 100_000
        assertTrue(LinkRules.decide(input(now, ackAt = now - 24_999)).linked)
        val d = LinkRules.decide(input(now, ackAt = now - 25_000))
        assertFalse(d.linked)
        assertEquals(Topology.WATCH_STANDALONE, d.topology)
    }

    @Test fun soloWithLiveBleObdIsDirectObd() {
        val now = start + 100_000
        assertEquals(Topology.WATCH_DIRECT_OBD, LinkRules.decide(input(now, solo = true, obdAt = now - 500)).topology)
        assertEquals(Topology.WATCH_STANDALONE, LinkRules.decide(input(now, solo = true, obdAt = now - 5_000)).topology)
        assertFalse("already recording solo: don't start again", LinkRules.decide(input(now, solo = true)).startSolo)
    }

    @Test fun emptyTopologyFromAnOlderPhoneMeansFusion() {
        val now = start + 2_000
        assertEquals(Topology.PHONE_WATCH_FUSION, LinkRules.decide(input(now, ackAt = now, topo = "")).topology)
    }
}
