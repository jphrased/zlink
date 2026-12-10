package com.jay.zlink.wear

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import org.json.JSONObject

/**
 * Distinct wrist signatures (same table as PATTERNS in src/wear/watchBridge.ts).
 * timings alternate off/on in ms; amplitudes 0–255 per segment.
 */
object HapticEngine {
    data class Wave(val timings: LongArray, val amps: IntArray)

    private fun w(vararg pairs: Pair<Long, Int>) = Wave(pairs.map { it.first }.toLongArray(), pairs.map { it.second }.toIntArray())

    val WAVES: Map<String, Wave> = mapOf(
        "street" to w(0L to 0, 40L to 170),                                              // soft single tick
        "spiritedPre" to w(0L to 0, 35L to 200, 40L to 0, 35L to 200),                   // pre-shift double-tap
        "spiritedShift" to w(0L to 0, 90L to 255),                                       // firm shift pulse
        "track" to w(0L to 0, 50L to 255, 30L to 0, 50L to 255, 30L to 0, 80L to 255),   // urgent triple
        "warmup" to w(0L to 0, 60L to 180, 60L to 0, 60L to 180),                        // oil warm: green light
        "heat" to w(0L to 0, 250L to 110, 200L to 0, 250L to 110),                       // slow heavy, low
        "knock" to w(0L to 0, 30L to 255, 40L to 0, 30L to 255, 40L to 0, 30L to 255),   // sharp triple
        "critical" to w(0L to 0, 1200L to 255),                                          // oil pressure
        "bookmark" to w(0L to 0, 30L to 120),                                            // subtle tick
        "cooldownDone" to w(0L to 0, 120L to 90, 150L to 0, 120L to 90),                 // gentle double
        "revMatch" to w(0L to 0, 40L to 160),
        "soft" to w(0L to 0, 30L to 90),
    )

    /** Watch-side safety net on top of the phone's debouncing: same kind can't repeat faster than this. */
    private val MIN_GAP = mapOf("heat" to 60_000L, "warmup" to 60_000L, "knock" to 3_000L, "critical" to 3_000L)
    private val lastAt = HashMap<String, Long>()

    /** Mode → confirmation / test pattern. */
    fun forMode(mode: String) = when (mode) {
        "street" -> "street"
        "track" -> "track"
        "stealth" -> "soft"
        else -> "spiritedShift" // spirited, auto
    }

    /** /zlink/cue { kind, timings?, amplitudes? }: built-in wave by kind, else the timings sent. */
    fun playJson(context: Context, json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val kind = o.optString("kind", "cue")
        val wave = WAVES[kind] ?: run {
            val t = o.optJSONArray("timings") ?: return
            val a = o.optJSONArray("amplitudes") ?: return
            if (t.length() == 0 || t.length() != a.length()) return
            Wave(LongArray(t.length()) { t.optLong(it).coerceIn(0, 3000) }, IntArray(a.length()) { a.optInt(it).coerceIn(0, 255) })
        }
        play(context, kind, wave)
    }

    fun play(context: Context, kind: String) { WAVES[kind]?.let { play(context, kind, it) } }

    private fun play(context: Context, kind: String, wave: Wave) {
        val now = System.currentTimeMillis()
        val gap = MIN_GAP[kind] ?: 0L
        if (gap > 0 && now - (lastAt[kind] ?: 0L) < gap) return
        lastAt[kind] = now
        LiveState.cue.value = kind to now
        vibrate(context, wave)
    }

    /**
     * Android drops ordinary vibrations from apps that aren't on screen, which is exactly when
     * cues arrive. Alarm-class vibrations get through (Do Not Disturb / Bedtime can still mute them).
     */
    private fun vibrate(context: Context, wave: Wave) {
        val v = vibrator(context)
        val effect = if (v.hasAmplitudeControl()) VibrationEffect.createWaveform(wave.timings, wave.amps, -1)
        else VibrationEffect.createWaveform(wave.timings, -1)
        if (Build.VERSION.SDK_INT >= 33) {
            v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
        }
    }

    private fun vibrator(context: Context): Vibrator =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
}
