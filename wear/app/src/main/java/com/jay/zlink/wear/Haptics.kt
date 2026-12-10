package com.jay.zlink.wear

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import org.json.JSONObject

/** Plays a /zlink/cue message: { kind, timings[], amplitudes[] } (see PATTERNS in watchBridge.ts). */
object Haptics {
    fun play(context: Context, json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val t = o.optJSONArray("timings") ?: return
        val a = o.optJSONArray("amplitudes") ?: return
        if (t.length() == 0 || t.length() != a.length()) return
        val timings = LongArray(t.length()) { t.optLong(it).coerceIn(0, 3000) }
        val amps = IntArray(a.length()) { a.optInt(it).coerceIn(0, 255) }
        LiveState.cue.value = o.optString("kind", "cue") to System.currentTimeMillis()
        vibrate(context, timings, amps)
    }

    /** Local test from the watch screen, no phone involved. */
    fun test(context: Context) = vibrate(context, longArrayOf(0, 70, 90, 70), intArrayOf(0, 230, 0, 230))

    /**
     * Android drops "plain" vibrations from apps that aren't on screen, which is exactly when
     * shift cues arrive. Tagging them as alarm-class lets them through (Do Not Disturb /
     * Bedtime mode can still silence them).
     */
    private fun vibrate(context: Context, timings: LongArray, amps: IntArray) {
        val v = vibrator(context)
        val effect = if (v.hasAmplitudeControl()) VibrationEffect.createWaveform(timings, amps, -1)
        else VibrationEffect.createWaveform(timings, -1)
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
