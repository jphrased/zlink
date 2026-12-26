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

    fun feed(t: Long, v: FloatArray, q: FloatArray?) {
        raw = sqrt((v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).toDouble())
        val w = if (q != null) toWorld(q, v) else doubleArrayOf(v[0].toDouble(), v[1].toDouble(), v[2].toDouble())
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

    companion object {
        const val SLOW_MS = 1_000.0
        const val FAST_MS = 60.0
        const val GAP_MS = 500L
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
