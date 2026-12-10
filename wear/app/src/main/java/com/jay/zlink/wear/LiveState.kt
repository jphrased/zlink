package com.jay.zlink.wear

import kotlinx.coroutines.flow.MutableStateFlow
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
            )
        } catch (_: Exception) { null }
    }
}

/** What the phone said in reply to our handshake (sent natively by the phone, even in the background). */
data class Ack(val session: Boolean, val js: Boolean, val shiftMode: String, val topology: String, val at: Long)

/** Live numbers while the watch records on its own (solo mode). */
data class SoloStats(
    val recording: Boolean = false,
    val kph: Double? = null,
    val gpsFix: Boolean = false,
    val startedAt: Long = 0L,
    val distKm: Double = 0.0,
    val last060: Double? = null,
    val best060: Double? = null,
    val bookmarks: Int = 0,
)

/** Process-wide state shared by the listener service, PhoneLink and the ViewModel. */
object LiveState {
    val frame = MutableStateFlow<TelemetryFrame?>(null)
    /** Phone said the session ended (or Bluetooth dropped): back to the gate right away. */
    val sessionEndedAt = MutableStateFlow(0L)
    val heartRate = MutableStateFlow<Int?>(null)
    val cue = MutableStateFlow<Pair<String, Long>?>(null)
    val lastHeard = MutableStateFlow<Long?>(null)
    /** Bluetooth-linked phone (Wear OS node) and whether the Data Layer sees ZLink installed on it. */
    val phoneName = MutableStateFlow<String?>(null)
    val phoneHasApp = MutableStateFlow<Boolean?>(null)
    val phoneChecked = MutableStateFlow(false)
    val ack = MutableStateFlow<Ack?>(null)
    val shiftMode = MutableStateFlow("auto")
    /** Epoch ms when the turbo cool-down countdown ends (0 = none). */
    val cooldownUntil = MutableStateFlow(0L)
    val cooldownSec = MutableStateFlow(60)
    val ambient = MutableStateFlow(false)
    val bookmarks = MutableStateFlow(0)
    val solo = MutableStateFlow(SoloStats())
    /** Solo trips stored on the watch, waiting to go to the phone. */
    val pendingSync = MutableStateFlow(0)
    val syncNote = MutableStateFlow<String?>(null)

    fun heard() { lastHeard.value = System.currentTimeMillis() }

    fun onAck(json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val mode = o.optString("shiftMode", shiftMode.value)
        ack.value = Ack(o.optBoolean("session"), o.optBoolean("js"), mode, o.optString("topology", ""), System.currentTimeMillis())
        shiftMode.value = mode
        if (!o.optBoolean("session")) sessionEndedAt.value = System.currentTimeMillis()
    }
}
