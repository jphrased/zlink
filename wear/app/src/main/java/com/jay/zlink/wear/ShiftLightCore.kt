package com.jay.zlink.wear

import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Shift light state machine, no Android: a line-for-line port of packages/telemetry-core/src/shiftLight.ts.
 * The constants below must equal packages/telemetry-core/shared/shift-light.json (a Jest contract test
 * checks), and ShiftLightCoreTest runs this class over the shared vectors file the TypeScript suite also runs.
 *
 *   off → approach (green arc segments fill) → ready (amber/Z-yellow, single tap) → shift (red/white flash,
 *   "↑ 4TH", double tap) → overRev (rapid red pulse, urgent buzz) → post (1 s quality tint) → off
 *
 * The phone runs the same machine at full OBD rate and sends stage changes instantly; this copy runs on
 * the watch for direct-OBD sessions and the indoor "Shift light preview".
 */
object ShiftLightConfig {
    const val APPROACH_RPM = 1500.0
    const val READY_RPM = 300.0
    const val READY_EXIT_RPM = 200.0
    const val OVER_REV_RPM = 150.0
    const val OVER_REV_MIN_TARGET = 5500.0
    const val SHIFT_HOLD_MS = 600L
    const val LOCK_WAIT_MS = 1500L
    const val POST_SHIFT_MS = 1000L
    const val MIN_THROTTLE = 10.0
    const val MIN_KPH = 3.0
    const val STEADY_RATE_MIN = 400.0
    const val STEADY_CV_MAX = 0.35
    const val FRESH_MS = 300L
    const val GOOD_MS = 700L
    const val LATE_MS = 1200L
    /** rpm older than this: coach shows "RPM signal lost" and no shift cue is sent or played */
    const val STALE_MS = 1000L
    /** a cue that arrives later than this after the phone sent it (queued over a reconnect) is dropped */
    const val CUE_MAX_AGE_MS = 2500L
    const val SEGMENTS_PHONE = 12
    const val SEGMENTS_WATCH = 24
}

enum class ShiftStage(val id: String) { OFF("off"), APPROACH("approach"), READY("ready"), SHIFT("shift"), OVER_REV("overRev"), POST("post");
    companion object { fun of(id: String?) = values().firstOrNull { it.id == id } ?: OFF }
}

data class ShiftLightIn(val t: Long, val rpm: Double, val gear: Int?, val throttle: Double, val kph: Double, val target: Double?, val ageMs: Long? = null, val topGear: Int = 6)

data class ShiftLightLog(val t: Long, val from: Int, val to: Int, val cueAt: Long?, val cueToLockMs: Long?, val overRev: Boolean, val peakRpm: Long, val target: Double, val quality: String)

data class ShiftLightOut(
    val stage: ShiftStage,
    val fill: Double,
    val rpmToShift: Long?,
    val secToShift: Double?,
    val nextGear: Int?,
    val event: ShiftStage?,
    val quality: String?,
    val log: ShiftLightLog?,
)

/** JavaScript Math.round (half up, toward +∞), so both ports round identically. */
internal fun jsRound(x: Double): Long = Math.floor(x + 0.5).toLong()

class ShiftLightCore {
    private var stage = ShiftStage.OFF
    private var stageAt = 0L
    private var rate = 0.0
    private val rates = ArrayList<Double>()
    private var prevT: Long? = null
    private var prevRpm = 0.0
    private var lockGear: Int? = null
    private var armedAt = Long.MIN_VALUE / 4
    private var cueAt: Long? = null
    private var sawOver = false
    private var peak = 0.0
    private var lastTarget = 0.0
    private var quality: String? = null

    private fun leadMs(gear: Int?) = if (gear == 1 || gear == 2) 280.0 else 120.0

    fun feed(f: ShiftLightIn): ShiftLightOut {
        val c = ShiftLightConfig
        val pt = prevT
        if (pt != null && f.t > pt) {
            val inst = ((f.rpm - prevRpm) * 1000.0) / (f.t - pt).toDouble()
            rate += (inst - rate) * 0.4
            rates.add(inst); if (rates.size > 5) rates.removeAt(0)
        }
        prevT = f.t; prevRpm = f.rpm
        val gear = f.gear
        var event: ShiftStage? = null
        var log: ShiftLightLog? = null
        fun go(s: ShiftStage) {
            if (s != stage) {
                stage = s; stageAt = f.t
                if (s == ShiftStage.READY || s == ShiftStage.SHIFT || s == ShiftStage.OVER_REV || s == ShiftStage.POST) event = s
            }
        }

        val armed = stage == ShiftStage.READY || stage == ShiftStage.SHIFT || stage == ShiftStage.OVER_REV
        if (stage == ShiftStage.OVER_REV) sawOver = true
        val lg = lockGear
        if (gear != null && lg != null && gear > lg && (armed || f.t - armedAt <= c.LOCK_WAIT_MS)) {
            val ca = cueAt
            val ms = if (ca != null) f.t - ca else null
            val q = when {
                ca == null -> "early"
                sawOver || ms!! > c.LATE_MS -> "late"
                ms <= c.GOOD_MS -> "good"
                else -> "ok"
            }
            log = ShiftLightLog(f.t, lg, gear, ca, ms, sawOver, jsRound(peak), lastTarget, q)
            quality = q
            reset()
            go(ShiftStage.POST)
        } else if (armed) { armedAt = f.t; if (gear != null) lockGear = gear; peak = max(peak, f.rpm) }

        val target = f.target
        val top = f.topGear
        fun out(s: ShiftStage, fill: Double, toShift: Long?, sec: Double?): ShiftLightOut {
            val lk = lockGear
            val next = when {
                gear != null && gear < top -> gear + 1
                lk != null && lk < top && (s == ShiftStage.SHIFT || s == ShiftStage.OVER_REV) -> lk + 1
                else -> null
            }
            return ShiftLightOut(s, fill, toShift, sec, next, event, if (s == ShiftStage.POST) quality else null, log)
        }

        if (stage == ShiftStage.POST) {
            if (f.t - stageAt < c.POST_SHIFT_MS) return out(ShiftStage.POST, 0.0, null, null)
            go(ShiftStage.OFF)
        }
        if (target == null) { reset(); go(ShiftStage.OFF); return out(ShiftStage.OFF, 0.0, null, null) }
        lastTarget = target

        if (target >= c.OVER_REV_MIN_TARGET && f.rpm >= target + c.OVER_REV_RPM) {
            if (cueAt == null) cueAt = f.t
            go(ShiftStage.OVER_REV); return out(ShiftStage.OVER_REV, 1.0, jsRound(target - f.rpm), null)
        }
        if (gear == null && (stage == ShiftStage.SHIFT || stage == ShiftStage.OVER_REV)) {
            if (f.t - armedAt <= c.LOCK_WAIT_MS) return out(if (stage == ShiftStage.OVER_REV) ShiftStage.OVER_REV else ShiftStage.SHIFT, 1.0, null, null)
            reset(); go(ShiftStage.OFF); return out(ShiftStage.OFF, 0.0, null, null)
        }
        if (gear == null || gear >= top || f.kph < c.MIN_KPH || (f.throttle < c.MIN_THROTTLE && stage != ShiftStage.SHIFT && stage != ShiftStage.OVER_REV)) {
            if (stage == ShiftStage.SHIFT && f.t - stageAt < c.SHIFT_HOLD_MS) return out(ShiftStage.SHIFT, 1.0, null, null)
            if (!(gear == null && f.t - armedAt <= c.LOCK_WAIT_MS)) reset()
            go(ShiftStage.OFF); return out(ShiftStage.OFF, 0.0, null, null)
        }

        val ahead = f.rpm + max(0.0, rate) * (leadMs(gear) / 1000.0)
        val toGo = target - ahead
        val rpmToShift = max(0L, jsRound((target - f.rpm) / 50.0) * 50)
        if (toGo <= 0 || ((stage == ShiftStage.SHIFT || stage == ShiftStage.OVER_REV) && (f.t - stageAt < c.SHIFT_HOLD_MS || f.rpm >= target - c.READY_RPM - c.READY_EXIT_RPM))) {
            if (cueAt == null) cueAt = f.t
            go(ShiftStage.SHIFT); return out(ShiftStage.SHIFT, 1.0, rpmToShift, null)
        }
        if (toGo <= c.READY_RPM || (stage == ShiftStage.READY && f.rpm >= target - c.READY_RPM - c.READY_EXIT_RPM)) {
            go(ShiftStage.READY); return out(ShiftStage.READY, 1.0, rpmToShift, steadySec(toGo, f.ageMs))
        }
        val from = target - c.APPROACH_RPM
        if (f.rpm >= from) {
            go(ShiftStage.APPROACH); return out(ShiftStage.APPROACH, min(1.0, (f.rpm - from) / (c.APPROACH_RPM - c.READY_RPM)), rpmToShift, null)
        }
        reset(); go(ShiftStage.OFF)
        return out(ShiftStage.OFF, 0.0, null, null)
    }

    private fun steadySec(toGo: Double, ageMs: Long?): Double? {
        val c = ShiftLightConfig
        if (ageMs != null && ageMs > c.FRESH_MS) return null
        if (rates.size < 5 || rates.any { it < c.STEADY_RATE_MIN }) return null
        var sum = 0.0; for (r in rates) sum += r
        val m = sum / rates.size
        var sq = 0.0; for (r in rates) sq += (r - m) * (r - m)
        val sd = sqrt(sq / rates.size)
        if (sd / m > c.STEADY_CV_MAX) return null
        return jsRound((max(0.0, toGo) / m) * 10) / 10.0
    }

    private fun reset() { cueAt = null; sawOver = false; peak = 0.0; lockGear = null }

    companion object {
        fun litSegments(fill: Double, n: Int) = jsRound(fill * n).toInt().coerceIn(0, n)
        fun ordinal(g: Int) = "$g" + when (g) { 1 -> "ST"; 2 -> "ND"; 3 -> "RD"; else -> "TH" }
        fun prompt(g: Int?) = if (g == null) "" else "↑ ${ordinal(g)}"
    }
}
