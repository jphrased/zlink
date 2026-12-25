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

/**
 * Direct OBD (watch → BLE adapter, no phone): the gear comes from the FS6R31A ratios (no debounce) and the target from
 * the locked table (ShiftPoints). If the car doesn't answer the gas pedal, "on throttle" means rpm is climbing.
 * Same ShiftLightCore as the phone.
 */
object DirectShiftLight {
    private var core = ShiftLightCore()
    private var hold = TargetHold()
    private var pedal = PedalScale()
    private var lastRpm = 0.0
    private val ratios = doubleArrayOf(3.794, 2.324, 1.624, 1.271, 1.0, 0.794)
    private const val FINAL = 3.538
    /** measured on this car (5th and 6th gear cruising, Dec 20 drives), as the phone uses; the sidewall size says 2.12 */
    const val TIRE_CIRC_M = 2.07

    fun gearFor(rpm: Double, kph: Double): Int? {
        if (kph < 4 || rpm < 1000) return null
        val overall = (rpm * TIRE_CIRC_M * 60) / (kph * 1000 * FINAL)
        var best: Int? = null; var err = 0.08
        ratios.forEachIndexed { i, g -> val e = abs(overall / g - 1); if (e < err) { err = e; best = i + 1 } }
        return best
    }

    /** New adapter connection: nothing carries over from the last drive. */
    fun reset() { core = ShiftLightCore(); hold = TargetHold(); pedal = PedalScale(); lastRpm = 0.0 }

    fun feed(context: Context, rpm: Double?, kph: Double?, pedalRaw: Double? = null, coolC: Double? = null) {
        if (rpm == null || kph == null) return
        val now = System.currentTimeMillis()
        val gear = gearFor(rpm, kph)
        val gas = pedalRaw?.let { pedal.feed(it) }
        val mode = LiveState.shiftMode.value
        val target = hold.feed(now, ShiftPoints.target(mode, gear, gas, coolC), gear, mode)
        val o = core.feed(ShiftLightIn(now, rpm, gear, gas ?: if (rpm > lastRpm) 60.0 else 0.0, kph, target))
        lastRpm = rpm
        LiveState.onLocalShiftLight(o, now)
        shiftLightHaptic(context, o.event)
    }
}
