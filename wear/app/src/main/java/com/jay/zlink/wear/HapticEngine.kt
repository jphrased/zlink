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
 *  - intensity scaling Light / Medium / Strong (set on the watch) for everything except the shift cues, which
 *    always play at full strength (preset Standard / Strong / Triple picks their pattern)
 *  - shift cues from the phone pass CueGate first: each plays once, duplicates and stale ones are dropped
 *  - watches without amplitude control fall back to on/off timings at the default strength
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

    /** Drops duplicate / out-of-order / stale shift cues (same rule as the phone). */
    val gate = CueGate()

    /**
     * /zlink/cue { kind, timings?, amplitudes?, sl?, sid?, seq?, t? }: shift cues go through CueGate and the watch's
     * haptic preset, then update the ring and play once. Built-in wave by kind, else the timings sent.
     */
    fun playJson(context: Context, json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val sent = o.optString("kind", "cue")
        val now = System.currentTimeMillis()
        val sid = o.optString("sid", "").ifEmpty { null }
        val seq = if (o.has("seq")) o.optLong("seq") else -1L
        // phone send time on the watch's clock (the two clocks can be seconds apart; see BookmarkClock.watchTime)
        // cues also measure the clock difference, so it's corrected even before the first telemetry frame (watch
        // app closed: only the background listener runs). Dec 20: every cue "2.5 s late", all dropped as stale.
        if (o.has("t")) LiveState.bookmarkClock.cue(now, o.optLong("t"))
        val t = if (o.has("t")) LiveState.bookmarkClock.watchTime(o.optLong("t")) else now
        SessionLog.cueReceived(sent, if (sid != null) seq else null, if (o.has("t")) now - t else null, now)
        if (!gate.admit(sid, seq, t, now)) { SessionLog.cueDropped(sent, gate.lastDrop ?: "?", now); return }
        // Watch Ultra cockpit: no shift cue while the telemetry feed (LINK LOST) or the rpm reading (RPM STALE) is stale; safety alerts always play
        val cl = LiveState.link(now)
        val rpmStale = LiveState.frame.value?.rpmStale == true
        if (!CockpitRules.admitCue(sent, cl, LiveState.framesExpected, rpmStale)) { SessionLog.cueDropped(sent, if (cl == CockpitRules.Link.LOST) "link lost (no fresh telemetry)" else "rpm stale", now); return }
        LiveState.onShiftCue(json)
        val kind = HapticWaves.forPreset(sent, WatchPrefs.hapticPreset())
        val wave = WAVES[kind] ?: run {
            val t = o.optJSONArray("timings") ?: return
            val a = o.optJSONArray("amplitudes") ?: return
            if (t.length() == 0 || t.length() != a.length()) return
            Wave(LongArray(t.length()) { t.optLong(it).coerceIn(0, 3000) }, IntArray(a.length()) { a.optInt(it).coerceIn(0, 255) }, Priority.EVENT)
        }
        play(context, kind, wave)
    }

    fun play(context: Context, kind: String) { WAVES[kind]?.let { play(context, kind, it) } }

    /** A shift-light cue made on the watch (direct OBD, preview, haptic test): the preset applies. */
    fun playShift(context: Context, kind: String) = play(context, HapticWaves.forPreset(kind, WatchPrefs.hapticPreset()))

    /** Parked Test Haptics sample (READY / SHIFT NOW / URGENT) with the current preset. */
    fun testSample(context: Context, kind: String) = playShift(context, kind)

    /** Parked "Test on Watch": Get Ready, then Shift Now 0.9 s later, with the given preset. */
    fun testPreset(context: Context, preset: String) {
        val p = if (preset in HapticWaves.PRESETS) preset else "strong"
        play(context, HapticWaves.forPreset("slReady", p))
        main.postDelayed({ play(context, HapticWaves.forPreset("slShift", p)) }, 900)
    }

    /** Plays a sequence (e.g. the launch tree) with gaps, on the main thread. */
    fun sequence(context: Context, steps: List<Pair<String, Long>>) {
        var at = 0L
        steps.forEach { (kind, delay) -> at += delay; main.postDelayed({ play(context, kind) }, at) }
    }

    @Synchronized private fun play(context: Context, kind: String, wave: Wave) {
        val now = System.currentTimeMillis()
        if (!policy.admit(kind, wave, now)) { SessionLog.cueDropped(kind, "busy (higher-priority buzz playing)", now); return }
        LiveState.cue.value = kind to now
        SessionLog.cuePlayed(kind, now)
        vibrate(context, wave, HapticWaves.fullStrength(kind))
    }

    private fun scaled(amps: IntArray): IntArray {
        val k = when (WatchPrefs.intensity(null)) { "light" -> 0.55; "medium" -> 0.8; else -> 1.0 }
        // safety alerts are never scaled down below 80 %
        return IntArray(amps.size) { i -> if (amps[i] == 0) 0 else (amps[i] * k).toInt().coerceIn(1, 255) }
    }

    /**
     * Android drops ordinary vibrations from apps that aren't on screen, which is exactly when
     * cues arrive. Alarm-class vibrations get through (Do Not Disturb / Bedtime can still mute them).
     */
    private var amplitudeLogged = false
    private fun vibrate(context: Context, wave: Wave, full: Boolean = false) {
        val v = vibrator(context)
        if (!amplitudeLogged) { amplitudeLogged = true; SessionLog.add("haptics", if (v.hasAmplitudeControl()) "amplitude control: yes (0-255)" else "no amplitude control: on/off at default strength") }
        v.cancel() // preempt whatever was playing (we only get here if this one is at least as important)
        val amps = if (full) wave.amps else if (wave.priority == Priority.SAFETY) IntArray(wave.amps.size) { i -> if (wave.amps[i] == 0) 0 else maxOf((wave.amps[i] * 0.8).toInt(), scaled(wave.amps)[i]) } else scaled(wave.amps)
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
