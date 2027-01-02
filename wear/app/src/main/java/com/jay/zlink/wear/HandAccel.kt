package com.jay.zlink.wear

import kotlin.math.abs
import kotlin.math.sqrt

/**
 * What the hand itself is doing, from the watch's "linear acceleration" sensor.
 *
 * Android says that sensor has gravity taken out. On Jay's Galaxy Watch it reads 10-11 m/s² with the wrist still
 * (18 calibration holds, 2026-12-25), so every rule that expects ~0 at rest failed: no hold ever locked, and no shift
 * throw could start. Nothing here trusts the sensor to have removed anything:
 *
 *   1. turn the reading into the world frame with the wrist orientation. Gravity then stays put however the wrist turns
 *   2. subtract what stays put: a running average over SLOW_MS (gravity, a sensor offset, the car braking or cornering)
 *   3. average the rest over FAST_MS as a VECTOR, so engine buzz cancels out (its magnitude never would)
 *
 * Works the same when gravity really is removed. Pure: JVM-tested.
 *
 * Dec 27-28: still 0 of 24 shifts. Six "at rest" readings (8.9 to 18.2 m/s², 28° to 65° from straight up) fit one cause
 * within 9°: the watch takes gravity away in a frame that is turned against its own orientation sensor, so what is left
 * changes with every tilt of the wrist and step 2 needs 2 s to catch up: each shift looked like waving. So the watch now
 * feeds the plain accelerometer (feedRaw): gravity there is always 9.81 straight up, which also shows how the two sensors
 * are turned against each other.
 *
 * Jan 1: that fits this watch on no drive either (gravity off by 4 to 7.5 m/s² on all five), so every turn of the wrist
 * still left a false push for a second or two, and ~1,500 movements came "with no still moment before". While the two
 * sensors disagree, only the SIZE of the reading counts: gravity is 9.81 however the watch is held.
 */
class HandAccel {
    private val slow = DoubleArray(3)
    private val fast = DoubleArray(3)
    private var lastT = 0L
    /** hand acceleration (m/s²): ~0 at rest */
    var mag = 0f; private set
    /** the same without step 3, for how sharp a gate entry is */
    var sharp = 0f; private set
    /** the sensor's own reading, only for the log */
    var raw = 0.0; private set

    /** How far (quarter turns about the screen's axis) the accelerometer is turned against the orientation sensor. */
    var turn = 0; private set
    private val turnErr = DoubleArray(4)
    private var turnT = 0L
    /** true = the orientation can't be trusted to say where gravity is */
    var sizeOnly = false; private set
    /** How far from "gravity straight up" the readings are with the chosen turn (m/s², running average). */
    val gravityErr get() = turnErr[turn]

    /** The plain accelerometer (gravity included) with the wrist orientation. */
    fun feedRaw(t: Long, v: FloatArray, q: FloatArray) {
        val dt = t - turnT
        val k = if (turnT == 0L || dt < 0) 1.0 else dt.coerceAtMost(GAP_MS) / (TURN_MS + dt.coerceAtMost(GAP_MS))
        turnT = t
        for (n in 0..3) { val w = toWorld(q, turned(v, n)); turnErr[n] += (len(w[0], w[1], w[2] - G).toDouble() - turnErr[n]) * k }
        val best = (0..3).minByOrNull { turnErr[it] }!!
        // with the screen level all four look alike: only a clear difference decides
        if (best != turn && turnErr[best] + TURN_MARGIN < turnErr[turn]) { turn = best; lastT = 0L }
        raw = len(v[0].toDouble(), v[1].toDouble(), v[2].toDouble()).toDouble()
        val off = if (sizeOnly) gravityErr > AGREE else gravityErr > DISAGREE
        if (off != sizeOnly) { sizeOnly = off; lastT = 0L }
        filter(t, if (sizeOnly) doubleArrayOf(0.0, 0.0, raw - G) else toWorld(q, turned(v, turn)).also { it[2] -= G })
    }

    /** The watch's own "linear acceleration", only for a watch without a plain accelerometer. */
    fun feed(t: Long, v: FloatArray, q: FloatArray?) {
        raw = sqrt((v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).toDouble())
        filter(t, if (q != null) toWorld(q, v) else doubleArrayOf(v[0].toDouble(), v[1].toDouble(), v[2].toDouble()))
    }

    private fun filter(t: Long, w: DoubleArray) {
        val dt = t - lastT
        if (lastT == 0L || dt < 0 || dt > GAP_MS) { w.copyInto(slow); fast.fill(0.0) } // first reading, or a pause: start over
        else {
            val ks = dt / (SLOW_MS + dt); val kf = dt / (FAST_MS + dt)
            for (k in 0..2) { slow[k] += (w[k] - slow[k]) * ks; fast[k] += (w[k] - slow[k] - fast[k]) * kf }
        }
        lastT = t
        sharp = len(w[0] - slow[0], w[1] - slow[1], w[2] - slow[2])
        mag = len(fast[0], fast[1], fast[2])
    }

    /** Log line for feedRaw: does the accelerometer agree with the orientation about which way is up? */
    fun line() = "accelerometer reads ${"%.1f".format(raw)} m/s², " + (if (turn == 0) "same way round as the orientation sensor" else "turned ${turn * 90}° against the orientation sensor (corrected)") + ", gravity off by ${"%.1f".format(gravityErr)} m/s²" + if (sizeOnly) " (going by the size of the reading)" else ""

    companion object {
        const val SLOW_MS = 1_000.0
        const val FAST_MS = 60.0
        const val GAP_MS = 500L
        const val G = 9.81
        const val TURN_MS = 2_000.0
        const val TURN_MARGIN = 1.0
        const val DISAGREE = 2.5
        const val AGREE = 1.2
        /** v turned by n quarter turns about the screen's axis. */
        fun turned(v: FloatArray, n: Int): FloatArray = when (n) { 1 -> floatArrayOf(-v[1], v[0], v[2]); 2 -> floatArrayOf(-v[0], -v[1], v[2]); 3 -> floatArrayOf(v[1], -v[0], v[2]); else -> v }
        private fun len(x: Double, y: Double, z: Double) = sqrt(x * x + y * y + z * z).toFloat()

        /** q = device → world (w, x, y, z), as SensorManager.getQuaternionFromVector gives it. */
        fun toWorld(q: FloatArray, v: FloatArray) = rotate(q[0].toDouble(), q[1].toDouble(), q[2].toDouble(), q[3].toDouble(), v[0].toDouble(), v[1].toDouble(), v[2].toDouble())
        fun toDevice(q: FloatArray, w: DoubleArray) = rotate(q[0].toDouble(), -q[1].toDouble(), -q[2].toDouble(), -q[3].toDouble(), w[0], w[1], w[2]).let { FloatArray(3) { k -> it[k].toFloat() } }
        private fun rotate(w: Double, x: Double, y: Double, z: Double, a: Double, b: Double, c: Double): DoubleArray {
            // v + 2w(u × v) + 2u × (u × v)
            val p = 2 * (y * c - z * b); val q = 2 * (z * a - x * c); val r = 2 * (x * b - y * a)
            return doubleArrayOf(a + w * p + y * r - z * q, b + w * q + z * p - x * r, c + w * r + x * q - y * p)
        }

        /**
         * One log line on whether the sensors agree with each other at rest: how hard "linear" acceleration reads, and how
         * far its direction is from where the orientation says up is. ~10 m/s² and a few degrees = gravity is still in it.
         */
        fun check(v: FloatArray, q: FloatArray): String {
            val w = toWorld(q, v); val m = len(w[0], w[1], w[2])
            val off = if (m < 1f) null else Math.toDegrees(kotlin.math.acos((abs(w[2]) / m).coerceIn(0.0, 1.0)))
            return "motion sensor reads ${"%.1f".format(m)} m/s² at rest" + (off?.let { ", ${it.toInt()}° from straight up" + if (m > 7f && it < 25) " (gravity left in; removed here)" else "" } ?: "")
        }
    }
}
