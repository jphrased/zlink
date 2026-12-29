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
 *  - Dwell (v0.8): while moving (> 5 km/h) with a calibrated WHEEL, time is split into shifter (hand within
 *    25° of a gear and nearer a gear than the wheel), wheel (within 25° of WHEEL and nearer it), or other.
 *  - Calibration confidence (v0.8): how far apart neighbouring gate positions are. Wrist orientation
 *    changes only a little between gears, so positions captured too close together can't be told apart.
 */
class WristKinematicsCore(
    private val gates: () -> Map<String, FloatArray>,
    private val speedKmh: () -> Double,
    private val onShift: (t: Long, ms: Long, smooth: Int) -> Unit,
    private val onRest: (t: Long) -> Unit,
    /** How hard the car itself is braking, pulling or cornering (m/s², 0 = unknown). */
    private val carAccel: () -> Double = { 0.0 },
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
    private var lastStepT = 0L
    var shifterMs = 0L; private set
    var wheelMs = 0L; private set
    var otherMs = 0L; private set

    // hand movements that weren't counted, by reason: goes in the drive log, so a drive with 0 shifts says why
    private var tooLong = 0
    private var tooShort = 0
    private var offGate = 0
    private var noCalm = 0
    private var wasActive = false

    /** "movements not counted as shifts: …" since the last call, then reset (null = none). */
    fun takeRejected(): String? {
        val parts = listOfNotNull(
            tooLong.takeIf { it > 0 }?.let { "$it kept moving too long" }, tooShort.takeIf { it > 0 }?.let { "$it too short" },
            offGate.takeIf { it > 0 }?.let { "$it ended away from the shifter" }, noCalm.takeIf { it > 0 }?.let { "$it with no still moment before" },
        )
        tooLong = 0; tooShort = 0; offGate = 0; noCalm = 0
        return if (parts.isEmpty()) null else "movements not counted as shifts: " + parts.joinToString(" · ")
    }

    fun gyro(mag: Float) { gyroMag = mag }
    fun orientation(q: FloatArray) { System.arraycopy(q, 0, quat, 0, 4); haveQuat = true }

    /** Hand acceleration (HandAccel) at time t (ms); drives the state machine. sharp = before the vibration average, for the jerk. */
    fun accel(t: Long, mag: Float, sharp: Float = mag) {
        // The watch rides in the car, so braking or cornering at 0.25 g looked like a hand on the move, and anything over
        // 0.1 g was never "calm": no shift could start. What is left after the car's share is the least the hand can be doing.
        accMag = (mag - carAccel().toFloat()).coerceAtLeast(0f)
        val jerkMag = (sharp - carAccel().toFloat()).coerceAtLeast(0f)
        if (prevAccT > 0 && t > prevAccT) {
            val jerk = abs(jerkMag - prevAccMag) / ((t - prevAccT) / 1000f)
            if (moving && jerk > peakJerk) peakJerk = jerk
        }
        prevAccMag = jerkMag; prevAccT = t
        step(t)
    }

    private fun step(t: Long) {
        // dwell: shifter vs wheel time while driving
        val dt = if (lastStepT in 1 until t) min(t - lastStepT, 200L) else 0L
        lastStepT = t
        if (dt > 0 && haveQuat && speedKmh() > 5) {
            when (zone(gates(), quat)) {
                Zone.SHIFTER -> shifterMs += dt
                Zone.WHEEL -> wheelMs += dt
                Zone.OTHER -> otherMs += dt
                null -> Unit
            }
        }
        val calm = gyroMag < CALM_GYRO && accMag < CALM_ACC
        val active = gyroMag > ACTIVE_GYRO || accMag > ACTIVE_ACC
        if (!moving) {
            if (calm) { if (calmSince == 0L) calmSince = t } else if (!active) calmSince = 0L
            if (active && calmSince != 0L && t - calmSince > 300) { moving = true; onset = t; peakJerk = 0f }
            else if (active && !wasActive) noCalm++
        } else {
            if (calm) {
                if (calmSince == 0L) calmSince = t
                if (t - calmSince > 150) {
                    moving = false
                    val ms = calmSince - onset
                    if (ms > MAX_THROW_MS) tooLong++ else if (ms < MIN_THROW_MS) tooShort++ else if (!endsInGate()) offGate++
                    else if (t - lastThrowAt > 800) {
                        lastThrowAt = t
                        onShift(t, ms, smoothness(peakJerk))
                    }
                }
            } else calmSince = 0L
            if (moving && t - onset > 2500) { moving = false; tooLong++ } // waving, not shifting
        }
        wasActive = active
        // shifter rest
        val g = gates()
        if (g.isNotEmpty() && haveQuat && speedKmh() > 40 && !moving) {
            val near = g.filterKeys { it != "WHEEL" }.values.any { poseDeg(it, quat) < REST_DEG }
            if (near && t - lastThrowAt > 2000) {
                if (inZoneSince == null) inZoneSince = t
                if (t - inZoneSince!! > 10_000 && t - lastRestAt > 30_000) { lastRestAt = t; onRest(t) }
            } else inZoneSince = null
        } else inZoneSince = null
    }

    private fun endsInGate(): Boolean {
        val g = gates().filterKeys { it != "WHEEL" }
        if (g.isEmpty() || !haveQuat) return true // not calibrated: every clean throw counts
        return g.values.any { poseDeg(it, quat) < GATE_DEG }
    }

    /** Shifter / wheel / other totals since the last call, then reset (sent to the phone every 30 s). */
    fun takeDwell(): LongArray { val r = longArrayOf(shifterMs, wheelMs, otherMs); shifterMs = 0; wheelMs = 0; otherMs = 0; return r }

    enum class Zone { SHIFTER, WHEEL, OTHER }

    /** Calibration confidence: 0–100 %, the closest neighbouring pair and its angle (null pair = not enough positions). */
    data class Confidence(val pct: Int, val a: String?, val b: String?, val deg: Double, val warn: String?)

    companion object {
        /** Gate positions next to each other on the 6MT H-pattern (R is beside 1), plus the wheel vs every gear. */
        val NEIGHBOURS = listOf("1" to "2", "3" to "4", "5" to "6", "1" to "3", "3" to "5", "2" to "4", "4" to "6", "R" to "1", "R" to "2", "N" to "3", "N" to "4")
        const val NEAR_DEG = 4.0   // closer than this: indistinguishable
        const val CLEAR_DEG = 14.0 // this far apart or more: 100 %
        const val WHEEL_MIN_DEG = 25.0 // wheel must sit outside the gear zone…
        const val WHEEL_CLEAR_DEG = 45.0 // …and this far for 100 %

        /** Which zone an orientation is in (null when WHEEL isn't calibrated). */
        fun zone(g: Map<String, FloatArray>, q: FloatArray): Zone? {
            val wheel = g["WHEEL"] ?: return null
            val gears = g.filterKeys { it != "WHEEL" }.values
            if (gears.isEmpty()) return null
            val dw = poseDeg(wheel, q)
            val dg = gears.minOf { poseDeg(it, q) }
            return when {
                dg < GATE_DEG && dg < dw -> Zone.SHIFTER
                dw < GATE_DEG && dw <= dg -> Zone.WHEEL
                else -> Zone.OTHER
            }
        }

        fun calibrationConfidence(g: Map<String, FloatArray>): Confidence {
            val pairs = NEIGHBOURS.mapNotNull { (a, b) -> val qa = g[a]; val qb = g[b]; if (qa != null && qb != null) Triple(a, b, poseDeg(qa, qb)) else null }
            if (pairs.isEmpty()) return Confidence(0, null, null, 0.0, "Not enough gate positions saved")
            val worst = pairs.minByOrNull { it.third }!!
            var pct = (((worst.third - NEAR_DEG) / (CLEAR_DEG - NEAR_DEG)).coerceIn(0.0, 1.0) * 100).toInt()
            var a = worst.first; var b = worst.second; var deg = worst.third
            g["WHEEL"]?.let { w ->
                val near = g.filterKeys { it != "WHEEL" }.map { (k, q) -> k to poseDeg(w, q) }.minByOrNull { it.second }
                if (near != null) {
                    val wp = (((near.second - WHEEL_MIN_DEG) / (WHEEL_CLEAR_DEG - WHEEL_MIN_DEG)).coerceIn(0.0, 1.0) * 100).toInt()
                    if (wp < pct) { pct = wp; a = "WHEEL"; b = near.first; deg = near.second }
                }
            }
            val nm = { k: String -> if (k == "WHEEL") "wheel" else if (k == "R" || k == "N") k else "${k}${when (k) { "1" -> "st"; "2" -> "nd"; "3" -> "rd"; else -> "th" }}" }
            val warn = if (pct >= 60) null else "${nm(a)} and ${nm(b)} are only ${deg.toInt()}° apart. Redo with your hand fully in each spot."
            return Confidence(pct, a, b, deg, warn)
        }

        const val CALM_GYRO = 0.6f
        const val CALM_ACC = 1.0f
        const val ACTIVE_GYRO = 1.5f
        const val ACTIVE_ACC = 2.5f
        const val MIN_THROW_MS = 120L
        const val MAX_THROW_MS = 1500L
        const val GATE_DEG = 25.0
        const val REST_DEG = 20.0

        /** Calibrate Shifter, parked: the 6MT H-pattern (Neutral first, Reverse last), then the hand on the wheel. */
        val CALIB_STEPS = listOf("N", "1", "2", "3", "4", "5", "6", "R", "WHEEL")

        /** A calibration hold must be still: every orientation within this of the average. */
        const val HOLD_MAX_SPREAD_DEG = 8.0

        /** Largest angle between any sample of a hold and its average (how much the hand moved). */
        fun holdSpreadDeg(c: List<FloatArray>, avg: FloatArray): Double = c.maxOfOrNull { angleDeg(it, avg) } ?: 0.0

        /**
         * Nearest calibrated gear position (N, 1–6, R; not WHEEL) to an orientation, if within GATE_DEG and clearly
         * nearer than the runner-up (3° margin), else null. Sent with each throw so the phone can cross-check
         * the rpm/speed gear (telemetry-core WristGearCheck).
         */
        fun nearestGate(g: Map<String, FloatArray>, q: FloatArray): String? {
            val d = g.filterKeys { it != "WHEEL" }.map { (k, v) -> k to poseDeg(v, q) }.sortedBy { it.second }
            val best = d.firstOrNull() ?: return null
            if (best.second >= GATE_DEG) return null
            val second = d.getOrNull(1)
            if (second != null && second.second - best.second < 3.0) return null
            return best.first
        }

        fun smoothness(peakJerk: Float): Int = (100f * (1f - ((peakJerk - 60f) / 340f).coerceIn(0f, 1f))).toInt()
        fun dot(a: FloatArray, b: FloatArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
        fun angleDeg(a: FloatArray, b: FloatArray): Double = Math.toDegrees(2 * acos(min(1.0, abs(dot(a, b).toDouble()))))

        /**
         * Angle between two wrist poses IGNORING which way the car points. The rotation vector is relative to north, so
         * the full angle to a gear saved with the car facing north is ~90° once the car faces east: after a calibration
         * nearly every real shift "ended away from the shifter" and was thrown out. Of the world-frame rotation from a to
         * b, the part about the vertical is the car's heading; what is left is the tilt of the wrist (angle between the
         * two gravity directions as the watch sees them), and only that is comparable between a parked and a moving car.
         */
        fun poseDeg(a: FloatArray, b: FloatArray): Double {
            // r = b * conj(a), scalar and vertical parts
            val w = (b[0] * a[0] + b[1] * a[1] + b[2] * a[2] + b[3] * a[3]).toDouble()
            val z = (-b[0] * a[3] - b[1] * a[2] + b[2] * a[1] + b[3] * a[0]).toDouble()
            return Math.toDegrees(2 * acos(min(1.0, sqrt(w * w + z * z))))
        }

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
