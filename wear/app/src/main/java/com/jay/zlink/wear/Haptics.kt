package com.jay.zlink.wear

import android.content.Context
import android.os.Build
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
        vibrator(context).vibrate(VibrationEffect.createWaveform(timings, amps, -1))
        LiveState.cue.value = o.optString("kind", "cue") to System.currentTimeMillis()
    }

    private fun vibrator(context: Context): Vibrator =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
}
