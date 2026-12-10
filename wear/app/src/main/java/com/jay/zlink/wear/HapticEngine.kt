package com.jay.zlink.wear

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import org.json.JSONObject

/**
 * Plays the wrist signatures (table in HapticWaves.kt, mirrored by PATTERNS in src/wear/watchBridge.ts).
 *  - timings alternate off/on in ms, amplitudes 0–255 per segment
 *  - priority queue: a safety alert cuts off a shift tick; a lower-priority cue that arrives
 *    while a higher one is still playing is dropped (a stale shift cue is worse than none)
 *  - intensity scaling Light / Medium / Strong (set on the watch)
 *  - watches without amplitude control fall back to on/off timings
 */
object HapticEngine {
    val WAVES: Map<String, Wave> get() = HapticWaves.WAVES

    /** Decides what plays (pure, unit-tested): per-cue minimum gaps and priority preemption. */
    val policy = HapticPolicy()
    private val main by lazy { Handler(Looper.getMainLooper()) }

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
            Wave(LongArray(t.length()) { t.optLong(it).coerceIn(0, 3000) }, IntArray(a.length()) { a.optInt(it).coerceIn(0, 255) }, Priority.EVENT)
        }
        play(context, kind, wave)
    }

    fun play(context: Context, kind: String) { WAVES[kind]?.let { play(context, kind, it) } }

    /** Plays a sequence (e.g. the launch tree) with gaps, on the main thread. */
    fun sequence(context: Context, steps: List<Pair<String, Long>>) {
        var at = 0L
        steps.forEach { (kind, delay) -> at += delay; main.postDelayed({ play(context, kind) }, at) }
    }

    @Synchronized private fun play(context: Context, kind: String, wave: Wave) {
        val now = System.currentTimeMillis()
        if (!policy.admit(kind, wave, now)) return
        LiveState.cue.value = kind to now
        vibrate(context, wave)
    }

    private fun scaled(amps: IntArray): IntArray {
        val k = when (WatchPrefs.intensity(null)) { "light" -> 0.55; "strong" -> 1.0; else -> 0.8 }
        // safety alerts are never scaled down below 80 %
        return IntArray(amps.size) { i -> if (amps[i] == 0) 0 else (amps[i] * k).toInt().coerceIn(1, 255) }
    }

    /**
     * Android drops ordinary vibrations from apps that aren't on screen, which is exactly when
     * cues arrive. Alarm-class vibrations get through (Do Not Disturb / Bedtime can still mute them).
     */
    private fun vibrate(context: Context, wave: Wave) {
        val v = vibrator(context)
        v.cancel() // preempt whatever was playing (we only get here if this one is at least as important)
        val amps = if (wave.priority == Priority.SAFETY) IntArray(wave.amps.size) { i -> if (wave.amps[i] == 0) 0 else maxOf((wave.amps[i] * 0.8).toInt(), scaled(wave.amps)[i]) } else scaled(wave.amps)
        val effect = if (v.hasAmplitudeControl()) VibrationEffect.createWaveform(wave.timings, amps, -1)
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
