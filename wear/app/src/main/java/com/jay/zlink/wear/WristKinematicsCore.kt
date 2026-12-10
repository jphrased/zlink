package com.jay.zlink.wear

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.min
import kotlin.math.sqrt

/**
 * The right-wrist shift-hand logic with no Android in it, so the JVM unit tests run the exact code the
 * watch runs. RightWristKinematicsEngine feeds it sensor values; tests feed synthetic traces.
 *
 *  - Shift throw: calm (gyro < 0.6 rad/s and accel < 1.0 m/s² for 300 ms) → hand moves (gyro > 1.5 rad/s
 *    or accel > 2.5 m/s²) → calm again for 150 ms. Throw time = onset to settle, counted if 120–1500 ms.
 *    Smoothness 0–100 from the peak jerk: ≤ 60 m/s³ = 100, ≥ 400 m/s³ = 0. Moving > 2.5 s = waving, not shifting.
 *    With a calibrated gate, a throw only counts if the hand ends within 25° of a gear position.
 *  - Shifter rest: hand within 20° of a gear position for > 10 s above 40 km/h with no throw → nudge
 *    (30 s cooldown).
 */
class WristKinematicsCore(
    private val gates: () -> Map<String, FloatArray>,
    private val speedKmh: () -> Double,
    private val onShift: (t: Long, ms: Long, smooth: Int) -> Unit,
    private val onRest: (t: Long) -> Unit,
) {
    private var accMag = 0f
    private var prevAccMag = 0f
    private var prevAccT = 0L
    private var gyroMag = 0f
    val quat = FloatArray(4)
    private var haveQuat = false

    private var calmSince = 0L
    private var moving = false
    private var onset = 0L
    private var peakJerk = 0f
    private var lastThrowAt = 0L
    private var inZoneSince: Long? = null
    private var lastRestAt = 0L

    fun gyro(mag: Float) { gyroMag = mag }
    fun orientation(q: FloatArray) { System.arraycopy(q, 0, quat, 0, 4); haveQuat = true }

    /** Linear-acceleration magnitude at time t (ms); drives the state machine. */
    fun accel(t: Long, mag: Float) {
        accMag = mag
        if (prevAccT > 0 && t > prevAccT) {
            val jerk = abs(accMag - prevAccMag) / ((t - prevAccT) / 1000f)
            if (moving && jerk > peakJerk) peakJerk = jerk
        }
        prevAccMag = accMag; prevAccT = t
        step(t)
    }

    private fun step(t: Long) {
        val calm = gyroMag < CALM_GYRO && accMag < CALM_ACC
        val active = gyroMag > ACTIVE_GYRO || accMag > ACTIVE_ACC
        if (!moving) {
            if (calm) { if (calmSince == 0L) calmSince = t } else if (!active) calmSince = 0L
            if (active && calmSince != 0L && t - calmSince > 300) { moving = true; onset = t; peakJerk = 0f }
        } else {
            if (calm) {
                if (calmSince == 0L) calmSince = t
                if (t - calmSince > 150) {
                    moving = false
                    val ms = calmSince - onset
                    if (ms in MIN_THROW_MS..MAX_THROW_MS && endsInGate() && t - lastThrowAt > 800) {
                        lastThrowAt = t
                        onShift(t, ms, smoothness(peakJerk))
                    }
                }
            } else calmSince = 0L
            if (t - onset > 2500) moving = false // waving, not shifting
        }
        // shifter rest
        val g = gates()
        if (g.isNotEmpty() && haveQuat && speedKmh() > 40 && !moving) {
            val near = g.filterKeys { it != "WHEEL" }.values.any { angleDeg(it, quat) < REST_DEG }
            if (near && t - lastThrowAt > 2000) {
                if (inZoneSince == null) inZoneSince = t
                if (t - inZoneSince!! > 10_000 && t - lastRestAt > 30_000) { lastRestAt = t; onRest(t) }
            } else inZoneSince = null
        } else inZoneSince = null
    }

    private fun endsInGate(): Boolean {
        val g = gates().filterKeys { it != "WHEEL" }
        if (g.isEmpty() || !haveQuat) return true // not calibrated: every clean throw counts
        return g.values.any { angleDeg(it, quat) < GATE_DEG }
    }

    companion object {
        const val CALM_GYRO = 0.6f
        const val CALM_ACC = 1.0f
        const val ACTIVE_GYRO = 1.5f
        const val ACTIVE_ACC = 2.5f
        const val MIN_THROW_MS = 120L
        const val MAX_THROW_MS = 1500L
        const val GATE_DEG = 25.0
        const val REST_DEG = 20.0

        fun smoothness(peakJerk: Float): Int = (100f * (1f - ((peakJerk - 60f) / 340f).coerceIn(0f, 1f))).toInt()
        fun dot(a: FloatArray, b: FloatArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
        fun angleDeg(a: FloatArray, b: FloatArray): Double = Math.toDegrees(2 * acos(min(1.0, abs(dot(a, b).toDouble()))))

        /** Average orientation of a calibration hold (sign-aligned: q and -q are the same rotation). null if < 10 samples. */
        fun averageQuaternion(c: List<FloatArray>): FloatArray? {
            if (c.size < 10) return null
            val ref = c[0]
            val sum = FloatArray(4)
            for (q in c) {
                val s = if (dot(q, ref) < 0) -1f else 1f
                for (i in 0..3) sum[i] += q[i] * s
            }
            val n = sqrt(sum.fold(0f) { a, x -> a + x * x })
            if (n < 1e-6f) return null
            return FloatArray(4) { sum[it] / n }
        }
    }
}
