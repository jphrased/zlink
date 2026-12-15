package com.jay.zlink.wear

import org.json.JSONObject

/** One live frame from the phone (/zlink/telemetry_frame, ~4 Hz). Mirrors WatchFrame in src/wear/watchBridge.ts. */
data class TelemetryFrame(
    val rpm: Double?,
    val gear: Int?,
    val kph: Double?,
    val oilC: Double?,
    val coolC: Double?,
    val iatC: Double?,
    val boostKpa: Double?,
    val peakBoostKpa: Double?,
    val target: Double?,
    val pre: Double?,
    val eff: String?,
    val mode: String,
    val drive: String,
    val push: Int,
    val imperial: Boolean,
    val receivedAt: Long,
    /** v0.9 shift light from the phone: stage, approach fill 0..1, gear to shift into, post-shift quality */
    val sl: String? = null,
    val slFill: Double = 0.0,
    val slNext: Int? = null,
    val slQ: String? = null,
    /** phone send time (phone clock), for the bookmark clock check; null from older phone builds */
    val t: Long? = null,
    /** simulator session on the phone (or the watch's own Demo Drive): labelled DEMO, not used for wrist-vs-OBD */
    val sim: Boolean = false,
    /** phone connected but its rpm reading is stale: RPM STALE, shift cues paused (older phones never set it) */
    val rpmStale: Boolean = false,
    /** ms since the last coolant / oil temp reading; null = unknown (older phone): no critical temperature face */
    val coolAge: Long? = null,
    val oilAge: Long? = null,
    /** Garage critical limits (°C) from the phone; null = older phone: CriticalWatch uses its safe defaults */
    val coolLimC: Double? = null,
    val oilLimC: Double? = null,
    /** Garage charge-air limit (°C); iatC is charge air only. null = older phone: 57.2 °C (135 °F) */
    val catLimC: Double? = null,
) {
    companion object {
        private fun JSONObject.num(k: String): Double? = if (isNull(k)) null else optDouble(k).takeUnless { it.isNaN() }

        fun parse(json: String, now: Long = System.currentTimeMillis()): TelemetryFrame? = try {
            val o = JSONObject(json)
            TelemetryFrame(
                rpm = o.num("rpm"), gear = o.num("gear")?.toInt(), kph = o.num("kph"),
                oilC = o.num("oilC"), coolC = o.num("coolC"), iatC = o.num("iatC"),
                boostKpa = o.num("boostKpa"), peakBoostKpa = o.num("peakBoostKpa"),
                target = o.num("target"), pre = o.num("pre"),
                eff = if (o.isNull("eff")) null else o.optString("eff"),
                mode = o.optString("mode", "auto"), drive = o.optString("drive", ""),
                push = o.optInt("push", 0), imperial = o.optBoolean("imp", true), receivedAt = now,
                sl = if (o.isNull("sl")) null else o.optString("sl", "").ifEmpty { null },
                slFill = o.num("slFill") ?: 0.0, slNext = o.num("slNext")?.toInt(),
                slQ = if (o.isNull("slQ")) null else o.optString("slQ", "").ifEmpty { null },
                t = if (o.has("t") && !o.isNull("t")) o.optLong("t") else null,
                sim = o.optBoolean("sim", false),
                rpmStale = o.optBoolean("rpmStale", false),
                coolAge = o.num("coolAge")?.toLong(), oilAge = o.num("oilAge")?.toLong(),
                coolLimC = o.num("coolLimC"), oilLimC = o.num("oilLimC"), catLimC = o.num("catLimC"),
            )
        } catch (_: Exception) { null }
    }
}
