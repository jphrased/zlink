package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The watch without the phone: locked shift points, warm-up lock, steady target. */
class ShiftPointsTest {
    @Test fun modesUseTheLockedTable() {
        assertEquals(2800.0, ShiftPoints.target("street", 2, 20.0, 90.0)!!, 0.0)
        assertEquals(3650.0, ShiftPoints.target("street", 2, 50.0, 90.0)!!, 0.0)
        assertEquals(4500.0, ShiftPoints.target("street", 2, 100.0, 90.0)!!, 0.0)
        assertEquals(5650.0, ShiftPoints.target("spirited", 3, 10.0, null)!!, 0.0)
        assertEquals(6600.0, ShiftPoints.target("track", 1, 10.0, null)!!, 0.0)
        assertNull(ShiftPoints.target("stealth", 2, 50.0, 90.0))
        assertNull(ShiftPoints.target("track", 6, 100.0, 90.0))
        assertNull(ShiftPoints.target("track", null, 100.0, 90.0))
    }

    @Test fun autoStaysOnLightGasUntilTheCoolantIsWarm() {
        assertEquals(2800.0, ShiftPoints.target("auto", 2, 100.0, null)!!, 0.0)
        assertEquals(2800.0, ShiftPoints.target("auto", 2, 100.0, 76.0)!!, 0.0)
        assertEquals(4500.0, ShiftPoints.target("auto", 2, 100.0, 77.0)!!, 0.0)
        assertEquals(2800.0, ShiftPoints.target("auto", 2, null, 90.0)!!, 0.0)
    }

    @Test fun targetStaysUpWhileYouLiftToShift() {
        val h = TargetHold()
        assertEquals(4000.0, h.feed(0, 4000.0, 2, "street")!!, 0.0)
        assertEquals(4000.0, h.feed(500, 2800.0, 2, "street")!!, 0.0)
        assertEquals(4000.0, h.feed(700, null, null, "street")!!, 0.0) // clutch in
        assertEquals(2850.0, h.feed(900, 2850.0, 3, "street")!!, 0.0)
        assertEquals(5650.0, h.feed(1000, 5650.0, 3, "spirited")!!, 0.0)
        assertNull(h.feed(1100, null, 6, "spirited"))
    }

    @Test fun pedalUsesItsRealTravel() {
        val p = PedalScale()
        assertEquals(0.0, p.feed(12.9), 0.01)
        assertEquals(100.0, p.feed(91.0), 0.01)
        assertEquals(50.0, p.feed(51.95), 0.01)
    }
}
