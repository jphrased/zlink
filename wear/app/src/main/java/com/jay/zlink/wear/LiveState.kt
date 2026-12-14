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
    /** v0.9 shift light from the phone: stage, approach fill 0..1, gear to shift into, post-shift quality */
    val sl: String? = null,
    val slFill: Double = 0.0,
    val slNext: Int? = null,
    val slQ: String? = null,
    /** phone send time (phone clock), for the bookmark clock check; null from older phone builds */
    val t: Long? = null,
    /** simulator session on the phone (or the watch's own Demo Drive): labelled DEMO, not used for wrist-vs-OBD */
    val sim: Boolean = false,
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
            )
        } catch (_: Exception) { null }
    }
}

/** What the ring shows right now (phone frames, instant phone cues, or the watch's own ShiftLightCore). */
data class ShiftLightView(val stage: ShiftStage = ShiftStage.OFF, val fill: Double = 0.0, val next: Int? = null, val quality: String? = null, val at: Long = 0L, val source: String = "phone")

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

/** Right-wrist shift kinematics for this drive (cockpit badge). */
data class WristStats(val shifts: Int = 0, val avgMs: Int = 0, val lastMs: Int = 0, val lastSmooth: Int = 0, val rests: Int = 0, val at: Long = 0L, val shifterMs: Long = 0L, val wheelMs: Long = 0L, val otherMs: Long = 0L)

/** Launch timer card: idle → armed (countdown) → result. */
data class LaunchState(
    val phase: String = "idle", // idle | armed | result | error
    val goAt: Long = 0L,
    val reactionMs: Int? = null,
    val peakG: Double? = null,
    val shift12Ms: Int? = null,
    val t060: Double? = null,
    val error: String? = null,
    val at: Long = 0L,
) {
    companion object {
        fun fromJson(json: String): LaunchState = try {
            val o = JSONObject(json)
            if (o.has("error")) LaunchState(phase = "error", error = o.optString("error"), at = System.currentTimeMillis())
            else LaunchState(
                phase = "result",
                reactionMs = if (o.isNull("reactionMs")) null else o.optInt("reactionMs"),
                peakG = if (o.isNull("peakG")) null else o.optDouble("peakG"),
                shift12Ms = if (o.isNull("shift12Ms")) null else o.optInt("shift12Ms"),
                t060 = if (o.isNull("t060")) null else o.optDouble("t060"),
                at = System.currentTimeMillis(),
            )
        } catch (_: Exception) { LaunchState() }
    }
}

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
    val wrist = MutableStateFlow(WristStats())
    val launch = MutableStateFlow(LaunchState())
    /** Direct BLE OBD-II (experimental): status line and the last rpm / speed it read. */
    val obdStatus = MutableStateFlow<String?>(null)
    val obdFrame = MutableStateFlow<Pair<Double?, Double?>?>(null) // rpm, km/h
    val obdAt = MutableStateFlow(0L)
    /** v0.9 shift light ring (green approach → amber ready → red/white shift → red over-rev → quality tint). */
    val shiftLight = MutableStateFlow(ShiftLightView())
    /** Watch Ultra cockpit: last critical alert (oil pressure / knock / heat) and when, for its own visual state. */
    val critical = MutableStateFlow<Pair<String, Long>?>(null)
    /** last bookmark (watch time) for the brief on-screen confirmation */
    val bookmarkAt = MutableStateFlow(0L)
    /** parked recap of the last drive */
    val recap = MutableStateFlow<DriveRecap?>(null)
    /** phone → watch clock offset from frame timestamps (bookmarks land on the right replay moment) */
    val bookmarkClock = BookmarkClock()
    /** how many places are listening for phone frames right now (cockpit screen, linked service, demo) */
    @Volatile var frameListeners = 0
    val framesExpected get() = frameListeners > 0 || DemoDrive.running

    /** Link state for the cockpit and the cue rule (fresh frames / lost / no drive). */
    fun link(now: Long = System.currentTimeMillis()) = CockpitRules.link(now, frame.value?.receivedAt, sessionEndedAt.value)

    /** Phone frame: steady-state stage (~10 Hz while lit). An instant cue from the last 120 ms wins over an older frame. */
    fun onFrameShiftLight(f: TelemetryFrame) {
        if (f.sl == null) return
        val cur = shiftLight.value
        val st = ShiftStage.of(f.sl)
        if (cur.source == "cue" && f.receivedAt - cur.at < 120 && st != cur.stage) return
        shiftLight.value = ShiftLightView(st, f.slFill, f.slNext, f.slQ, f.receivedAt, "phone")
    }

    /** Instant stage change from a phone cue (/zlink/cue kinds slReady, slShift, slOver, slPost, slStage). */
    fun onShiftCue(json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        if (!o.has("sl")) return
        val st = ShiftStage.of(o.optString("sl"))
        val next = if (o.isNull("next")) null else o.optInt("next")
        val q = if (o.isNull("q")) null else o.optString("q")
        val now = System.currentTimeMillis()
        shiftLight.value = ShiftLightView(st, if (st == ShiftStage.POST) 0.0 else 1.0, next, q, now, "cue")
        if (st == ShiftStage.POST) DriveSession.quality(now, q)
    }

    /** Watch-computed stage (direct OBD, preview): same ShiftLightCore as the phone's TypeScript. */
    fun onLocalShiftLight(o: ShiftLightOut, now: Long) {
        shiftLight.value = ShiftLightView(o.stage, o.fill, o.nextGear, o.quality, now, "watch")
    }

    fun recordThrow(t: Long, ms: Long, smooth: Int) {
        val w = wrist.value
        val n = w.shifts + 1
        wrist.value = w.copy(shifts = n, avgMs = ((w.avgMs.toLong() * w.shifts + ms) / n).toInt(), lastMs = ms.toInt(), lastSmooth = smooth, at = t)
    }

    fun heard() { lastHeard.value = System.currentTimeMillis() }

    fun onAck(json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val mode = o.optString("shiftMode", shiftMode.value)
        ack.value = Ack(o.optBoolean("session"), o.optBoolean("js"), mode, o.optString("topology", ""), System.currentTimeMillis())
        shiftMode.value = mode
        if (!o.optBoolean("session")) sessionEndedAt.value = System.currentTimeMillis()
    }
}
