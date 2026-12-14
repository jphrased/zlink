package com.jay.zlink.wear

/**
 * Every wrist signature in one place, no Android (mirrored by PATTERNS in src/wear/watchBridge.ts; a Jest
 * contract test compares the two tables). Timings alternate off/on in ms, amplitudes 0–255 per segment.
 */
enum class Priority { HABIT, SHIFT, EVENT, SAFETY }

data class Wave(val timings: LongArray, val amps: IntArray, val priority: Priority) {
    val durationMs get() = timings.sum()
}

object HapticWaves {

    private fun w(p: Priority, timings: LongArray, amps: IntArray) = Wave(timings, amps, p)

    val WAVES: Map<String, Wave> = mapOf(
        // shift cues (mode-aware)
        "street" to w(Priority.SHIFT, longArrayOf(0, 35), intArrayOf(0, 140)),
        "spiritedPre" to w(Priority.SHIFT, longArrayOf(0, 30, 45, 30), intArrayOf(0, 160, 0, 160)),
        "spiritedShift" to w(Priority.SHIFT, longArrayOf(0, 85), intArrayOf(0, 240)),
        "track" to w(Priority.SHIFT, longArrayOf(0, 45, 30, 45, 30, 80), intArrayOf(0, 255, 0, 255, 0, 255)),
        // engine and thermal protection
        "warmup" to w(Priority.EVENT, longArrayOf(0, 50, 70, 90), intArrayOf(0, 150, 0, 230)),
        "heat" to w(Priority.SAFETY, longArrayOf(0, 240, 180, 240), intArrayOf(0, 255, 0, 255)),
        "knock" to w(Priority.SAFETY, longArrayOf(0, 25, 25, 25, 25, 25, 25, 25), intArrayOf(0, 255, 0, 255, 0, 255, 0, 255)),
        "critical" to w(Priority.SAFETY, longArrayOf(0, 1200), intArrayOf(0, 255)), // oil pressure
        // driver habit and track
        "shifterRest" to w(Priority.HABIT, longArrayOf(0, 25, 120, 25), intArrayOf(0, 110, 0, 110)),
        "launch1" to w(Priority.EVENT, longArrayOf(0, 60), intArrayOf(0, 180)),
        "launch2" to w(Priority.EVENT, longArrayOf(0, 60), intArrayOf(0, 200)),
        "launchGo" to w(Priority.EVENT, longArrayOf(0, 140), intArrayOf(0, 255)),
        "hit60" to w(Priority.EVENT, longArrayOf(0, 70, 50, 110), intArrayOf(0, 220, 0, 255)),
        // bookmark: the lightest, shortest tap on the wrist, so it never reads as a shift cue
        "bookmark" to w(Priority.EVENT, longArrayOf(0, 18), intArrayOf(0, 110)),
        "cooldownDone" to w(Priority.EVENT, longArrayOf(0, 80, 100, 80), intArrayOf(0, 160, 0, 160)),
        // misc
        "revMatch" to w(Priority.SHIFT, longArrayOf(0, 40), intArrayOf(0, 160)),
        "soft" to w(Priority.HABIT, longArrayOf(0, 30), intArrayOf(0, 90)),
        // shift light (paired with the ring colours), v1.0 after the first in-car test (the old taps were too short to feel
        // over the wheel). Standard: Get Ready = two short taps, Shift Now = one longer firm pulse. Over-rev: its own rapid buzz.
        "slReady" to w(Priority.SHIFT, longArrayOf(0, 60, 80, 60), intArrayOf(0, 220, 0, 220)),
        "slShift" to w(Priority.SHIFT, longArrayOf(0, 300), intArrayOf(0, 255)), // v1.1: longer (Jay, 2026-12-14)
        "slOver" to w(Priority.SHIFT, longArrayOf(0, 30, 25, 30, 25, 30, 25, 30), intArrayOf(0, 255, 0, 255, 0, 255, 0, 255)),
        // Strong preset (default): Jay's double pulse to get ready, a longer pulse to shift
        "slReadyStrong" to w(Priority.SHIFT, longArrayOf(0, 120, 60, 120), intArrayOf(0, 255, 0, 255)),
        "slShiftStrong" to w(Priority.SHIFT, longArrayOf(0, 450), intArrayOf(0, 255)),
        // Triple preset (to try on the Watch Ultra): Jay's sustained triple pulse to shift
        "slShiftTriple" to w(Priority.SHIFT, longArrayOf(0, 220, 50, 220, 50, 300), intArrayOf(0, 255, 0, 255, 0, 255)),
        // Calibrate Shifter: a gate position locked in
        "calibLock" to w(Priority.EVENT, longArrayOf(0, 80, 60, 160), intArrayOf(0, 200, 0, 255)),
    )

    val PRESETS = listOf("standard", "strong", "triple")

    /** Shift-light cue for a preset (the phone's presetKind() maps the same way). Other cues are unchanged. */
    fun forPreset(kind: String, preset: String): String = when {
        preset == "standard" -> kind
        kind == "slReady" -> "slReadyStrong"
        kind == "slShift" -> if (preset == "triple") "slShiftTriple" else "slShiftStrong"
        else -> kind
    }

    /** Shift cues (and the calibration buzz) always play at full amplitude: the Light/Medium setting only softens the rest. */
    fun fullStrength(kind: String) = kind.startsWith("sl") || kind == "calibLock"
}

/**
 * Wrist cue admission, no Android: a cue plays unless its own minimum gap hasn't passed (watch-side
 * safety net on top of the phone's debouncing) or a more important cue is still playing. Equal or
 * higher priority preempts whatever is on the wrist, so a safety alert always cuts off a shift tick.
 */
class HapticPolicy {
    private val lastAt = HashMap<String, Long>()
    private var playingUntil = 0L
    private var playingPriority = Priority.HABIT

    fun admit(kind: String, wave: Wave, now: Long): Boolean {
        val gap = MIN_GAP[kind] ?: 0L
        if (gap > 0 && lastAt[kind] != null && now - lastAt[kind]!! < gap) return false
        if (now < playingUntil && wave.priority < playingPriority) return false // something more important is on the wrist
        lastAt[kind] = now
        playingUntil = now + wave.durationMs
        playingPriority = wave.priority
        return true
    }

    companion object {
        val MIN_GAP = mapOf("heat" to 90_000L, "warmup" to 60_000L, "knock" to 15_000L, "critical" to 3_000L, "shifterRest" to 30_000L)

        /** Problems with a waveform (empty = valid): VibrationEffect.createWaveform rules plus our own limits. */
        fun problems(w: Wave): List<String> {
            val out = mutableListOf<String>()
            if (w.timings.isEmpty()) out += "no segments"
            if (w.timings.size != w.amps.size) out += "timings ${w.timings.size} vs amplitudes ${w.amps.size}"
            if (w.timings.any { it < 0 }) out += "negative timing"
            if (w.amps.any { it !in 0..255 }) out += "amplitude outside 0–255"
            if (w.timings.isNotEmpty() && w.timings.sum() == 0L) out += "zero duration"
            if (w.durationMs > 1500) out += "longer than 1.5 s (${w.durationMs} ms)"
            // even segments are pauses (amplitude 0), odd segments are pulses (amplitude > 0)
            w.amps.forEachIndexed { i, a -> if (i % 2 == 0 && a != 0) out += "segment $i should be a pause"; if (i % 2 == 1 && a == 0) out += "segment $i should be a pulse" }
            return out
        }
    }
}

/**
 * Parked Test Haptics samples (label → cue kind). Ready and Shift Now go through the preset (Standard / Strong);
 * Urgent is the over-rev burst every preset shares. They differ by pulse count and length, not just strength,
 * so they stay recognisable with eyes closed on watches without amplitude control.
 */
object HapticSamples {
    const val URGENT = "slOver"
    val SAMPLES = listOf("READY" to "slReady", "SHIFT NOW" to "slShift", "URGENT" to URGENT)
    /** Presets offered on the watch (Triple still plays if the phone picked it). */
    val OFFERED = listOf("standard", "strong")
}
