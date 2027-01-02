package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Synthetic right-wrist traces at 50 Hz (20 ms) through the same core the watch runs. */
class WristKinematicsTest {
    private data class Shift(val t: Long, val ms: Long, val smooth: Int)

    private class Rig(gates: Map<String, FloatArray> = emptyMap(), var speed: Double = 60.0, var car: Double = 0.0) {
        val shifts = mutableListOf<Shift>()
        val rests = mutableListOf<Long>()
        val core = WristKinematicsCore({ gates }, { speed }, { t, ms, s -> shifts += Shift(t, ms, s) }, { rests += it }, { car })
        var t = 1_000_000L
        fun sample(acc: Float, gyro: Float, q: FloatArray? = null) { q?.let { core.orientation(it) }; core.gyro(gyro); core.accel(t, acc); t += 20 }
        fun calm(ms: Long, q: FloatArray? = null) = repeat((ms / 20).toInt()) { sample(0.3f, 0.2f, q) }
        /** A throw: smooth bell-shaped accel/gyro for `ms`, peak accel `peak` m/s². */
        fun throwHand(ms: Long, peak: Float, end: FloatArray? = null) {
            val n = (ms / 20).toInt()
            for (i in 0 until n) { val x = sin(PI * (i + 0.5) / n).toFloat(); sample(maxOf(2.6f, peak * x), 1.6f + 2f * x, if (i == n - 1) end else null) }
        }
        /** A notchy throw: the hand slams into the gate (a 30 m/s² spike in one sample). */
        fun notchyThrow(ms: Long) { val n = (ms / 20).toInt(); for (i in 0 until n) sample(if (i == n / 2) 30f else 4f, 2.5f) }
    }

    /** A wrist pose tilted by deg (about a level axis: what tells poses apart whichever way the car points). */
    private fun quat(tiltDeg: Double): FloatArray { val h = Math.toRadians(tiltDeg) / 2; return floatArrayOf(cos(h).toFloat(), sin(h).toFloat(), 0f, 0f) }
    /** The same pose after the car turned by deg (rotation about the vertical, applied in the world frame). */
    private fun turned(q: FloatArray, deg: Double): FloatArray {
        val h = Math.toRadians(deg) / 2; val c = cos(h).toFloat(); val s = sin(h).toFloat()
        return floatArrayOf(c * q[0] - s * q[3], c * q[1] - s * q[2], c * q[2] + s * q[1], c * q[3] + s * q[0])
    }

    /** What the watch feels, through the same filter the engine uses: hand motion (world frame) + gravity + engine buzz + the car. */
    private fun feedRaw(gravity: Double, buzz: Double, car: Double = 0.0): Pair<List<Long>, List<Float>> {
        val shifts = mutableListOf<Long>(); val calmMag = mutableListOf<Float>()
        val core = WristKinematicsCore({ emptyMap() }, { 60.0 }, { _, ms, _ -> shifts += ms }, {})
        val f = HandAccel()
        for (i in 0 until 300) {
            val t = 1_000_000L + i * 20; val ms = i * 20
            val inThrow = ms in 3_000 until 3_300
            val x = (ms - 3_000) / 300.0
            val push = if (inThrow) 9.0 * sin(2 * PI * x) else 0.0 // speeds up, then slows down
            val q = quat(if (ms < 3_000) 20.0 else if (inThrow) 20.0 - 30.0 * x else -10.0)
            val b = buzz * sin(2 * PI * 37.5 * ms / 1000.0 + 0.4)
            val v = HandAccel.toDevice(q, doubleArrayOf(push + b, car + b, gravity + b))
            val g = if (inThrow) 2.2f else 0.2f
            core.gyro(g); core.orientation(q)
            f.feed(t, v, q); core.accel(t, f.mag, f.sharp)
            if (ms in 1_500 until 3_000) calmMag += f.mag
        }
        return shifts to calmMag
    }

    @Test fun shiftsAreSeenWithGravityStillInTheReading() {
        for (g in listOf(0.0, 9.81, 10.3)) for (buzz in listOf(0.0, 1.5)) for (car in listOf(0.0, 3.0)) {
            val (shifts, calm) = feedRaw(g, buzz, car)
            assertTrue("gravity $g buzz $buzz car $car: at rest reads ${calm.max()}", calm.max() < WristKinematicsCore.CALM_ACC)
            assertEquals("gravity $g buzz $buzz car $car: shifts $shifts", 1, shifts.size)
            assertTrue("throw ${shifts[0]} ms", shifts[0] in 200..700)
        }
    }

    /**
     * Dec 27-28, 0 of 24 shifts: the watch's gravity-free reading had gravity taken away in a frame turned against the
     * orientation sensor. A shift tilts the wrist, so what was left jumped by several m/s² and never settled in time.
     */
    private fun shiftOnThisWatch(turn: Int, plain: Boolean): Pair<List<Long>, HandAccel> {
        val shifts = mutableListOf<Long>()
        val core = WristKinematicsCore({ emptyMap() }, { 60.0 }, { _, ms, _ -> shifts += ms }, {})
        val f = HandAccel()
        for (i in 0 until 400) {
            val ms = i * 20; val t = 1_000_000L + ms
            val inThrow = ms in 4_000 until 4_300
            val x = (ms - 4_000) / 300.0
            val push = if (inThrow) 9.0 * sin(2 * PI * x) else 0.0
            val q = quat(if (ms < 4_000) 40.0 else if (inThrow) 40.0 - 30.0 * x else 10.0)
            val buzz = 0.8 * sin(2 * PI * 37.5 * ms / 1000.0 + 0.4)
            val real = HandAccel.toDevice(q, doubleArrayOf(push + buzz, buzz, 9.81 + buzz)) // what the case feels
            val up = HandAccel.toDevice(q, doubleArrayOf(0.0, 0.0, 9.81))
            core.gyro(if (inThrow) 2.2f else 0.2f); core.orientation(q)
            if (plain) f.feedRaw(t, HandAccel.turned(real, (4 - turn) % 4), q)
            else { val g = HandAccel.turned(up, turn); f.feed(t, FloatArray(3) { real[it] - g[it] }, q) }
            core.accel(t, f.mag, f.sharp)
        }
        return shifts to f
    }

    @Test fun shiftsAreSeenWhateverWayRoundTheAccelerometerIs() {
        assertEquals("the watch's own gravity-free reading, as on Dec 27", 0, shiftOnThisWatch(2, plain = false).first.size)
        for (turn in 0..3) {
            val (shifts, f) = shiftOnThisWatch(turn, plain = true)
            assertEquals("turned ${turn * 90}°: found", turn, f.turn)
            assertEquals("turned ${turn * 90}°: shifts $shifts", 1, shifts.size)
            assertTrue("throw ${shifts[0]} ms", shifts[0] in 200..700)
            assertTrue("gravity off by ${f.gravityErr}", f.gravityErr < 2.0)
        }
    }

    /** Jan 1: gravity 4 to 7.5 m/s² away from where the orientation says it is. Hand from the wheel to the knob, half a second there, shift. */
    @Test fun aShiftIsSeenWhenTheOrientationIsWrongAboutUp() {
        for (wrong in listOf(0.0, 25.0, 35.0, 45.0)) {
            val shifts = mutableListOf<Long>()
            val core = WristKinematicsCore({ emptyMap() }, { 60.0 }, { _, ms, _ -> shifts += ms }, {})
            val f = HandAccel()
            for (i in 0 until 600) {
                val ms = i * 20; val t = 1_000_000L + ms
                val inThrow = ms in 9_000 until 9_300
                val x = (ms - 9_000) / 300.0
                val reach = ms in 7_950 until 8_350
                val wheel = 60.0 * (1 - ((ms - 7_950) / 400.0).coerceIn(0.0, 1.0))
                val real = quat(wheel + if (ms < 9_000) 0.0 else if (inThrow) -30.0 * x else -30.0)
                val push = if (inThrow) 9.0 * sin(2 * PI * x) else 0.0
                val v = HandAccel.toDevice(real, doubleArrayOf(push, 0.0, 9.81 + 0.5 * push))
                val h = Math.toRadians(wrong) / 2 // the two sensors' axes are turned against each other
                val q = floatArrayOf((cos(h) * real[0]).toFloat(), (cos(h) * real[1]).toFloat(), (sin(h) * real[0]).toFloat(), (sin(h) * real[1]).toFloat())
                core.gyro(if (inThrow || reach) 2.2f else 0.2f); core.orientation(q)
                f.feedRaw(t, v, q); core.accel(t, f.mag, f.sharp)
            }
            assertEquals("off by $wrong°", wrong >= 25.0, f.sizeOnly)
            // the reach is a clean movement too (only a calibration tells it from a shift). Both used to run together
            assertEquals("off by $wrong°: $shifts", 2, shifts.size)
            assertTrue("off by $wrong°: $shifts", shifts.all { it in 200..700 })
        }
    }

    /** The six "at rest" readings of Dec 27-28: size and angle belong together only if gravity was taken away the wrong way round. */
    @Test fun theLoggedReadingsAreGravityTakenAwayTheWrongWayRound() {
        for ((size, angle) in listOf(12.6 to 49, 12.0 to 49, 10.6 to 52, 17.7 to 28, 8.9 to 65, 18.2 to 31))
            assertEquals("$size m/s²", angle.toDouble(), Math.toDegrees(kotlin.math.acos(size / (2 * 9.81))), 10.0)
    }

    @Test fun theDriveLogSaysWhyMovementsWereNotShifts() {
        val r = Rig(mapOf("WHEEL" to quat(90.0), "3" to quat(0.0)))
        r.calm(500, quat(85.0)); r.throwHand(1_800, 4f, end = quat(5.0)); r.calm(500, quat(5.0))
        r.throwHand(300, 6f, end = quat(80.0)); r.calm(500, quat(80.0))
        assertEquals("movements not counted as shifts: 1 kept moving too long · 1 ended away from the shifter", r.core.takeRejected())
        assertNull(r.core.takeRejected())
    }

    @Test fun aShiftStillCountsAfterTheCarTurns() {
        val gates = mapOf("WHEEL" to quat(90.0), "3" to quat(0.0), "4" to quat(-40.0))
        for (heading in listOf(0.0, 45.0, 90.0, 180.0, 270.0)) {
            assertEquals("same wrist, car turned $heading°", 0.0, WristKinematicsCore.poseDeg(quat(-40.0), turned(quat(-40.0), heading)), 0.2)
            assertEquals("tilt is still told apart at $heading°", 40.0, WristKinematicsCore.poseDeg(quat(0.0), turned(quat(-40.0), heading)), 0.2)
            val r = Rig(gates)
            r.calm(500, turned(quat(85.0), heading)); r.throwHand(300, 6f, end = turned(quat(-38.0), heading)); r.calm(400, turned(quat(-38.0), heading))
            assertEquals("shift into 4th at heading $heading°", 1, r.shifts.size)
            assertEquals("4", WristKinematicsCore.nearestGate(gates, turned(quat(-38.0), heading)))
        }
    }

    /** 0.3 g of braking felt by the watch: before the phone sent the car's G this was never calm, and never a clean start. */
    @Test fun theCarBrakingIsNotTheHandMoving() {
        val unaware = Rig(); repeat(100) { unaware.sample(3.0f, 0.2f) }; unaware.throwHand(300, 6f); unaware.calm(400)
        assertEquals("the old behaviour", 0, unaware.shifts.size)
        val r = Rig(car = 2.9)
        repeat(100) { r.sample(3.0f, 0.2f) }
        assertEquals("braking alone is no shift", 0, r.shifts.size)
        r.throwHand(300, 6f); repeat(20) { r.sample(3.0f, 0.2f) }
        assertEquals("a shift while braking counts", 1, r.shifts.size)
    }

    @Test fun cleanThrowIsTimedFromOnsetToSettle() {
        val r = Rig()
        r.calm(500); r.throwHand(300, 6f); r.calm(400)
        assertEquals(1, r.shifts.size)
        val s = r.shifts[0]
        assertTrue("throw ms ${s.ms}", s.ms in 280..340)
        assertTrue("smooth ${s.smooth}", s.smooth in 0..100)
    }

    @Test fun notchyThrowScoresLowerThanACleanOne() {
        val a = Rig(); a.calm(500); a.throwHand(300, 6f); a.calm(400)
        val b = Rig(); b.calm(500); b.notchyThrow(300); b.calm(400)
        assertEquals(1, b.shifts.size)
        assertTrue("clean ${a.shifts[0].smooth} vs notchy ${b.shifts[0].smooth}", a.shifts[0].smooth > b.shifts[0].smooth)
        assertTrue(b.shifts[0].smooth < 30)
    }

    @Test fun tooFastOrTooLongIsNotAShift() {
        val r = Rig()
        r.calm(500); r.throwHand(80, 6f); r.calm(400) // a twitch
        r.calm(500); r.throwHand(1_800, 4f); r.calm(400) // reaching for something
        r.calm(500); r.throwHand(3_000, 4f); r.calm(400) // waving
        assertEquals(emptyList<Shift>(), r.shifts)
    }

    @Test fun needsCalmBeforeTheThrow() {
        val r = Rig()
        r.throwHand(300, 6f); r.calm(400) // no calm lead-in
        assertEquals(0, r.shifts.size)
    }

    @Test fun withACalibratedGateOnlyThrowsThatEndInAGearCount() {
        val gates = mapOf("WHEEL" to quat(90.0), "3" to quat(0.0), "4" to quat(-40.0))
        val r = Rig(gates)
        r.calm(500, quat(85.0)); r.throwHand(300, 6f, end = quat(5.0)); r.calm(400, quat(5.0)) // ends at 3rd
        assertEquals(1, r.shifts.size)
        r.calm(1_000, quat(85.0)); r.throwHand(300, 6f, end = quat(80.0)); r.calm(400, quat(80.0)) // back to the wheel
        assertEquals("a throw back to the wheel is not a shift", 1, r.shifts.size)
    }

    @Test fun shifterRestNudgesAfter10sAbove40kmh() {
        val gates = mapOf("WHEEL" to quat(90.0), "3" to quat(0.0))
        val r = Rig(gates, speed = 80.0)
        r.calm(9_000, quat(10.0))
        assertEquals(0, r.rests.size)
        r.calm(2_000, quat(10.0))
        assertEquals(1, r.rests.size)
        r.calm(20_000, quat(10.0))
        assertEquals("30 s cooldown", 1, r.rests.size)
        r.calm(12_000, quat(10.0))
        assertEquals(2, r.rests.size)
    }

    @Test fun noShifterRestAtLowSpeedOrWithTheHandOnTheWheel() {
        val gates = mapOf("WHEEL" to quat(90.0), "3" to quat(0.0))
        val slow = Rig(gates, speed = 25.0); slow.calm(15_000, quat(5.0))
        assertEquals(0, slow.rests.size)
        val wheel = Rig(gates, speed = 90.0); wheel.calm(15_000, quat(88.0))
        assertEquals(0, wheel.rests.size)
    }

    @Test fun calibrationAveragesAHoldAndHandlesTheDoubleCover() {
        val held = (0 until 75).map { i -> val q = quat(30.0 + (if (i % 2 == 0) 2.0 else -2.0)); if (i % 3 == 0) FloatArray(4) { -q[it] } else q }
        val avg = WristKinematicsCore.averageQuaternion(held)
        assertNotNull(avg)
        assertTrue("angle ${WristKinematicsCore.angleDeg(avg!!, quat(30.0))}", WristKinematicsCore.angleDeg(avg, quat(30.0)) < 1.0)
        assertNull("too short a hold", WristKinematicsCore.averageQuaternion(held.take(9)))
    }

    @Test fun smoothnessScale() {
        assertEquals(100, WristKinematicsCore.smoothness(40f))
        assertEquals(100, WristKinematicsCore.smoothness(60f))
        assertEquals(0, WristKinematicsCore.smoothness(400f))
        assertEquals(50, WristKinematicsCore.smoothness(230f))
    }

    // ---- v0.8: dwell (shifter vs wheel) and calibration confidence ----
    private fun gate(spacing: Double, wheelAt: Double = -90.0): Map<String, FloatArray> = mapOf(
        "WHEEL" to quat(wheelAt), "R" to quat(-spacing), "1" to quat(0.0), "2" to quat(spacing * 0.5), "3" to quat(spacing * 1.5),
        "4" to quat(spacing * 2.0), "5" to quat(spacing * 3.0), "6" to quat(spacing * 3.5),
    )

    @Test fun dwellSplitsShifterWheelAndOther() {
        val r = Rig(gate(16.0))
        r.calm(10_000, quat(-90.0))  // hand on the wheel
        r.calm(4_000, quat(24.0))     // resting on the shifter (4th)
        r.calm(2_000, quat(150.0))    // somewhere else (phone, mirror)
        val d = r.core.takeDwell()
        assertTrue("wheel ${d[1]}", d[1] in 9_800..10_100)
        assertTrue("shifter ${d[0]}", d[0] in 3_900..4_100)
        assertTrue("other ${d[2]}", d[2] in 1_900..2_100)
        assertEquals(0L, r.core.takeDwell().sum()) // reset after take
    }

    @Test fun dwellNotCountedParkedOrUncalibrated() {
        val parked = Rig(gate(16.0), speed = 0.0); parked.calm(5_000, quat(-90.0))
        assertEquals(0L, parked.core.takeDwell().sum())
        val noWheel = Rig(gate(16.0).filterKeys { it != "WHEEL" }); noWheel.calm(5_000, quat(0.0))
        assertEquals(0L, noWheel.core.takeDwell().sum())
    }

    @Test fun calibrationConfidenceWarnsWhenNeighboursAreTooClose() {
        val good = WristKinematicsCore.calibrationConfidence(gate(30.0))
        assertEquals(100, good.pct)
        assertNull(good.warn)
        val tight = WristKinematicsCore.calibrationConfidence(gate(10.0)) // 1–2 only 5° apart
        assertTrue("pct ${tight.pct}", tight.pct < 20)
        assertNotNull(tight.warn)
        assertTrue(tight.warn!!, tight.warn!!.contains("1st and 2nd"))
        val wheelClose = WristKinematicsCore.calibrationConfidence(gate(30.0, wheelAt = -30.0)) // wheel 30° from 1st/R
        assertEquals("WHEEL", wheelClose.a)
        assertTrue("pct ${wheelClose.pct}", wheelClose.pct < 60)
        assertEquals(0, WristKinematicsCore.calibrationConfidence(emptyMap()).pct)
    }
}
