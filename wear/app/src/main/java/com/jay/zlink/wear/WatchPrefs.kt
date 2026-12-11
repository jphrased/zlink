package com.jay.zlink.wear

import android.content.Context
import android.content.SharedPreferences

/** Watch settings: link mode (auto/manual), haptic intensity, experimental direct BLE OBD. */
object WatchPrefs {
    private var prefs: SharedPreferences? = null
    fun init(context: Context) { if (prefs == null) prefs = context.applicationContext.getSharedPreferences("zlink_watch", Context.MODE_PRIVATE) }

    fun intensity(context: Context?): String { context?.let { init(it) }; return prefs?.getString("intensity", "medium") ?: "medium" }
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
}
