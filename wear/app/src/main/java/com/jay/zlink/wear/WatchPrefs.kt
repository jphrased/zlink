package com.jay.zlink.wear

import android.content.Context
import android.content.SharedPreferences

/** Watch settings: link mode (auto/manual), haptic intensity, experimental direct BLE OBD. */
object WatchPrefs {
    private var prefs: SharedPreferences? = null
    fun init(context: Context) { if (prefs == null) prefs = context.applicationContext.getSharedPreferences("zlink_watch", Context.MODE_PRIVATE) }

    /** Light / Medium / Strong for non-shift buzzes (shift cues always play at full strength). Default Strong since v1.0. */
    fun intensity(context: Context?): String { context?.let { init(it) }; return prefs?.getString("intensity", "strong") ?: "strong" }
    fun setIntensity(v: String) = prefs?.edit()?.putString("intensity", v)?.apply()

    /** auto: unlock / go solo by itself. manual: stay on the gate until you choose. */
    fun linkMode(): String = prefs?.getString("linkMode", "auto") ?: "auto"
    fun setLinkMode(v: String) = prefs?.edit()?.putString("linkMode", v)?.apply()

    fun gateJson(): String? = prefs?.getString("gates", null)
    fun setGateJson(v: String?) = prefs?.edit()?.putString("gates", v)?.apply()

    fun directObd(): Boolean = prefs?.getBoolean("directObd", false) ?: false
    fun setDirectObd(v: Boolean) = prefs?.edit()?.putBoolean("directObd", v)?.apply()

    /** Shift-light ring brightness: auto (night-dim 7 pm–7 am), full, night (dimmed, red instead of white flash). */
    fun ringBrightness(): String = prefs?.getString("ringBrightness", "auto") ?: "auto"
    fun setRingBrightness(v: String) = prefs?.edit()?.putString("ringBrightness", v)?.apply()

    /** Shift buzz preset: standard (2 taps / 1 firm pulse), strong (double pulse / long pulse, default), triple. */
    fun hapticPreset(): String = prefs?.getString("hapticPreset", "strong") ?: "strong"
    fun setHapticPreset(v: String) { if (v in HapticWaves.PRESETS) prefs?.edit()?.putString("hapticPreset", v)?.apply() }

    /** Keep the screen on while the drive cockpit is showing (FLAG_KEEP_SCREEN_ON; costs battery). */
    fun keepScreenOn(): Boolean = prefs?.getBoolean("keepScreenOn", true) ?: true
    fun setKeepScreenOn(v: Boolean) = prefs?.edit()?.putBoolean("keepScreenOn", v)?.apply()

    /** Shifter calibration profile, schema 2 (ShifterProfile JSON). The older `gates` save is the fallback. */
    fun shifterProfileJson(): String? = prefs?.getString("shifterProfile", null)
    fun setShifterProfileJson(v: String?) = prefs?.edit()?.putString("shifterProfile", v)?.apply()

    /** Recap of the last drive, shown on the parked view. */
    fun recapJson(): String? = prefs?.getString("recap", null)
    fun setRecapJson(v: String?) = prefs?.edit()?.putString("recap", v)?.apply()
}
