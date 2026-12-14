package com.jay.zlink.wear

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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

/**
 * Settings → SHIFT LIGHT PREVIEW: a 14-second scripted run fed through ShiftLightCore on the watch alone, so every
 * colour and buzz can be checked indoors: 1st→2nd on the light (green → amber → red/white → teal), a late 2nd→3rd
 * that over-revs (rapid red), and a short-shift (early). Target 6,600 rpm.
 */
object ShiftLightPreview {
    private var job: Job? = null
    val running get() = job?.isActive == true

    /** (gear, rpm/s climb, shift at rpm) legs of the preview run */
    private val legs = listOf(Triple(1, 2600.0, 6600.0), Triple(2, 1500.0, 6850.0), Triple(3, 900.0, 5600.0), Triple(4, 650.0, 0.0))

    fun start(context: Context, scope: CoroutineScope) {
        job?.cancel()
        val core = ShiftLightCore()
        job = scope.launch {
            var t = System.currentTimeMillis()
            var rpm = 3800.0
            for ((gear, climb, shiftAt) in legs) {
                val until = if (shiftAt > 0) shiftAt else 6200.0
                while (rpm < until) {
                    rpm += climb * 0.05
                    val o = core.feed(ShiftLightIn(t, rpm, gear, 100.0, 40.0 + gear * 25, 6600.0, 80))
                    LiveState.onLocalShiftLight(o, System.currentTimeMillis()); shiftLightHaptic(context, o.event)
                    delay(50); t += 50
                }
                if (shiftAt <= 0) break
                // clutch in ~350 ms, then the next gear locks with the rpm dropped by the ratio step
                repeat(7) {
                    rpm -= 180
                    val o = core.feed(ShiftLightIn(t, rpm, null, 0.0, 40.0 + gear * 25, 6600.0, 80))
                    LiveState.onLocalShiftLight(o, System.currentTimeMillis()); shiftLightHaptic(context, o.event)
                    delay(50); t += 50
                }
                rpm = shiftAt * (DIRECT_RATIOS[gear] / DIRECT_RATIOS[gear - 1])
            }
            repeat(30) {
                val o = core.feed(ShiftLightIn(t, rpm, 4, 0.0, 120.0, 6600.0, 80))
                LiveState.onLocalShiftLight(o, System.currentTimeMillis())
                delay(50); t += 50
            }
            LiveState.shiftLight.value = ShiftLightView()
        }
    }

    fun stop() { job?.cancel(); LiveState.shiftLight.value = ShiftLightView() }

    private val DIRECT_RATIOS = doubleArrayOf(3.794, 2.324, 1.624, 1.271, 1.0, 0.794)
}
