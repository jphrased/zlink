package com.jay.zlink.wear

import kotlin.math.max
import kotlin.math.min

/**
 * Coach's upshift points for drives where the watch runs without the phone: the same locked table as
 * packages/telemetry-core/src/shiftPoints.ts (test/shift-points.test.ts compares every number). With the phone
 * connected the target comes from the phone. These numbers never change without Jay's explicit permission.
 */
object ShiftPoints {
    val DAILY_LIGHT = intArrayOf(3100, 2800, 2850, 2900, 2950)
    val DAILY_FULL = intArrayOf(4600, 4500, 4400, 4300, 4300)
    val BACKROAD = intArrayOf(5850, 5800, 5650, 5600, 5500)
    val CIRCUIT = intArrayOf(6600, 6550, 6500, 6450, 6400)
    const val LIGHT_GAS = 25.0
    const val FULL_GAS = 75.0
    /** AUTO's warm-up lock, 170 °F */
    const val COOLANT_WARM_C = (170 - 32) / 1.8

    /**
     * Street = Daily, Spirited = Backroad, Track = Circuit. Auto = Daily, on the light-gas row until the coolant reads
     * 170 °F; it never moves to Backroad here because the watch doesn't read boost or oil. No gas reading = light gas.
     */
    fun target(mode: String, gear: Int?, gas: Double?, coolC: Double?): Double? {
        if (gear == null || gear < 1 || gear > 5) return null
        val i = gear - 1
        return when (mode) {
            "track" -> CIRCUIT[i].toDouble()
            "spirited" -> BACKROAD[i].toDouble()
            "street", "auto" -> {
                val cold = mode == "auto" && (coolC == null || coolC < COOLANT_WARM_C)
                val k = min(1.0, max(0.0, ((if (cold) 0.0 else gas ?: 0.0) - LIGHT_GAS) / (FULL_GAS - LIGHT_GAS)))
                jsRound(DAILY_LIGHT[i] + k * (DAILY_FULL[i] - DAILY_LIGHT[i])).toDouble()
            }
            else -> null
        }
    }
}

/** Keeps the target up for 1.5 s when the gas eases, so lifting to shift can't call a second shift (as the phone's ShiftTargetHold). */
class TargetHold {
    private val recent = ArrayDeque<Pair<Long, Double>>()
    private var key: String? = null
    private var gear: Int? = null
    fun feed(t: Long, target: Double?, gear: Int?, mode: String): Double? {
        if (gear != null && this.gear != null && gear != this.gear) recent.clear()
        if (gear != null) this.gear = gear
        if (mode != key || (recent.isNotEmpty() && t < recent.last().first)) { recent.clear(); key = mode }
        while (recent.isNotEmpty() && t - recent.first().first > ShiftLightConfig.LOCK_WAIT_MS) recent.removeFirst()
        if (target != null) recent.addLast(t to target)
        else if (gear != null) { recent.clear(); return null } // top gear, or no cues in this mode
        return recent.maxOfOrNull { it.second }
    }
}

/** Gas pedal in % of its real travel, learned as it moves: PID 49 reads 12.9 foot off and 91 floored on the RZ34 (as the phone's PedalScale). */
class PedalScale {
    private var rest: Double? = null
    private var full = 0.0
    fun feed(raw: Double): Double {
        if (raw < 30) rest = min(rest ?: raw, raw)
        full = max(full, raw)
        val r = rest ?: 0.0; val f = max(full, 85.0)
        return if (f - r < 20) raw else ((raw - r) / (f - r) * 100).coerceIn(0.0, 100.0)
    }
}
