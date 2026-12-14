package com.jay.zlink.wear

import android.content.Context
import kotlin.math.abs

/** Plays the shift-light haptic for a stage change (Stealth: none; Street: no Get Ready tap, soft tick to shift). */
internal fun shiftLightHaptic(context: Context, ev: ShiftStage?) {
    val mode = LiveState.shiftMode.value
    if (ev == null || mode == "stealth") return
    val street = mode == "street"
    val kind = when (ev) {
        ShiftStage.READY -> if (street) null else "slReady"
        ShiftStage.SHIFT -> if (street) "street" else "slShift"
        ShiftStage.OVER_REV -> "slOver"
        else -> null
    } ?: return
    HapticEngine.playShift(context, kind)
}

/** Shift rpm the watch uses on its own (direct OBD): the Watch mode's built-in points. */
internal fun watchTarget(mode: String): Double? = when (mode) {
    "track" -> 6750.0
    "spirited", "auto" -> 6400.0
    "street" -> 4500.0
    else -> null
}

/**
 * Direct OBD (watch → BLE adapter, no phone): the watch reads only rpm and speed, so the gear comes from the
 * FS6R31A ratios (no debounce) and "on throttle" means rpm is climbing. Same ShiftLightCore as the phone.
 */
object DirectShiftLight {
    private val core = ShiftLightCore()
    private var lastRpm = 0.0
    private val ratios = doubleArrayOf(3.794, 2.324, 1.624, 1.271, 1.0, 0.794)
    private const val FINAL = 3.538
    private const val TIRE_CIRC_M = 2.12

    fun gearFor(rpm: Double, kph: Double): Int? {
        if (kph < 4 || rpm < 1000) return null
        val overall = (rpm * TIRE_CIRC_M * 60) / (kph * 1000 * FINAL)
        var best: Int? = null; var err = 0.08
        ratios.forEachIndexed { i, g -> val e = abs(overall / g - 1); if (e < err) { err = e; best = i + 1 } }
        return best
    }

    fun feed(context: Context, rpm: Double?, kph: Double?) {
        if (rpm == null || kph == null) return
        val now = System.currentTimeMillis()
        val o = core.feed(ShiftLightIn(now, rpm, gearFor(rpm, kph), if (rpm > lastRpm) 60.0 else 0.0, kph, watchTarget(LiveState.shiftMode.value)))
        lastRpm = rpm
        LiveState.onLocalShiftLight(o, now)
        shiftLightHaptic(context, o.event)
    }
}
