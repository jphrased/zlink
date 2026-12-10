package com.jay.zlink.wear

import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject

/** One live frame from the phone (path /zlink/tile, ~4 Hz). Mirrors TileData in src/wear/watchBridge.ts. */
data class Tile(
    val oilC: Double?,
    val push: Int,
    val gear: Int?,
    val rpm: Double?,
    val target: Double?,
    val kph: Double?,
    val boostKpa: Double?,
    val mode: String,
    val imperial: Boolean,
    val receivedAt: Long,
) {
    companion object {
        private fun JSONObject.num(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k).takeUnless { it.isNaN() }

        fun parse(json: String, now: Long = System.currentTimeMillis()): Tile? = try {
            val o = JSONObject(json)
            Tile(
                oilC = o.num("oilC"),
                push = o.optInt("push", 0),
                gear = o.num("gear")?.toInt(),
                rpm = o.num("rpm"),
                target = o.num("target"),
                kph = o.num("kph"),
                boostKpa = o.num("boostKpa"),
                mode = o.optString("mode", ""),
                imperial = o.optBoolean("imp", true),
                receivedAt = now,
            )
        } catch (_: Exception) {
            null
        }
    }
}

/** Process-wide state shared by the message listeners and the screen. */
object LiveState {
    val tile = MutableStateFlow<Tile?>(null)
    val heartRate = MutableStateFlow<Int?>(null)
    /** Last wrist cue: kind + time, so the screen can flash. */
    val cue = MutableStateFlow<Pair<String, Long>?>(null)
    /** Any message from the phone (cue or live data), for the "last heard from phone" line. */
    val lastHeard = MutableStateFlow<Long?>(null)
    /** Name of the phone the watch is linked to over Bluetooth (Wear OS node), or null if none. */
    val phoneName = MutableStateFlow<String?>(null)
    val phoneChecked = MutableStateFlow(false)
}
