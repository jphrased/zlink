package com.jay.zlink.wear

import androidx.compose.ui.graphics.Color
import java.util.Calendar

private val SlAmber = Color(0xFFF5B800) // Ikazuchi / Z yellow
private val SlTeal = Color(0xFF2DD4BF)
private val SlOrange = Color(0xFFFF6A3D)
private val SlCyan = Color(0xFF22D3EE)

/** Post-shift tint by quality: good teal, ok amber, late (over-rev / slow) orange-red, early (before the light) cyan. */
fun qualityColor(q: String?): Color = when (q) { "good" -> SlTeal; "ok" -> SlAmber; "late" -> SlOrange; "early" -> SlCyan; else -> SlTeal }
fun qualityLabel(q: String?): String = CockpitCore.qualityText(q)

/** Night-dim: the pref, or "auto" between 7 pm and 7 am. */
fun ringNight(pref: String = WatchPrefs.ringBrightness(), hour: Int = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)): Boolean =
    pref == "night" || (pref == "auto" && (hour >= 19 || hour < 7))
