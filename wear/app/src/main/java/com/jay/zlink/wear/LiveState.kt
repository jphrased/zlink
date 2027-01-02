package com.jay.zlink.wear

import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject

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
    /** When the background session's own sensor last gave a heart rate (PowerRules.screenHeartRateNeeded). */
    @Volatile var sessionHrAt = 0L
    val cue = MutableStateFlow<Pair<String, Long>?>(null)
    val lastHeard = MutableStateFlow<Long?>(null)
    /** Bluetooth-linked phone (Wear OS node) and whether the Data Layer sees ZLink installed on it. */
    val phoneName = MutableStateFlow<String?>(null)
    val phoneHasApp = MutableStateFlow<Boolean?>(null)
    val phoneChecked = MutableStateFlow(false)
    val ack = MutableStateFlow<Ack?>(null)
    val shiftMode = MutableStateFlow("auto")
    /** driving mode in use, picked on the phone or the watch (DriveMode.base); null = not heard yet */
    val driveMode = MutableStateFlow<String?>(null)
    /** a mode picked on the watch that the phone hasn't confirmed yet */
    val modePick = ModePick()
    /** Epoch ms when the turbo cool-down countdown ends (0 = none). */
    val cooldownUntil = MutableStateFlow(0L)
    val cooldownSec = MutableStateFlow(60)
    val ambient = MutableStateFlow(false)
    val bookmarks = MutableStateFlow(0)
    val solo = MutableStateFlow(SoloStats())
    /** Solo trips stored on the watch, waiting to go to the phone. */
    val pendingSync = MutableStateFlow(0)
    val syncNote = MutableStateFlow<String?>(null)
    /** Build of a watch update that just finished arriving (0 = none). */
    val updateReady = MutableStateFlow(0L)
    val wrist = MutableStateFlow(WristStats())
    val launch = MutableStateFlow(LaunchState())
    /** v0.9 shift light ring (green approach → amber ready → red/white shift → red over-rev → quality tint). */
    val shiftLight = MutableStateFlow(ShiftLightView())
    /** Watch 1.1 critical face: decided from fresh verified readings in each frame (not from cues) */
    val criticalWatch = CriticalWatch()
    /** last bookmark (watch time) for the brief on-screen confirmation, and whether it waits on the watch for the link */
    val bookmarkAt = MutableStateFlow(0L)
    val bookmarkPending = MutableStateFlow(false)
    /** parked recap of the last drive */
    val recap = MutableStateFlow<DriveRecap?>(null)
    /** the watch app's screen is in front (MainActivity started): phone requests can open things directly */
    val onScreen = MutableStateFlow(false)
    /** phone asked for Calibrate Shifter (Coach / Garage): watch time of the request, 0 = none */
    val calibrateRequest = MutableStateFlow(0L)
    /** phone-guided calibration session id from /zlink/calibrate {guided, sid} (CalibRemote) */
    val calibGuidedSid = MutableStateFlow<String?>(null)
    /** latest /zlink/calib_cmd from the phone (raw JSON, with a counter so the same command twice still arrives) */
    val calibCmd = MutableStateFlow<Pair<Long, String>?>(null)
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

    fun recordThrow(t: Long, ms: Long, smooth: Int) {
        val w = wrist.value
        val n = w.shifts + 1
        wrist.value = w.copy(shifts = n, avgMs = ((w.avgMs.toLong() * w.shifts + ms) / n).toInt(), lastMs = ms.toInt(), lastSmooth = smooth, at = t)
    }

    fun heard() { lastHeard.value = System.currentTimeMillis() }

    /**
     * The phone's driving mode, from /zlink/drive_mode ([at] = when it was changed there, [re] = the watch pick it answers) or a live frame. A newer pick
     * on the watch wins until the phone has it. Kept for the next time the app opens.
     */
    fun onDriveMode(drive: String?, at: Long? = null, re: Long? = null) {
        val m = DriveMode.base(drive) ?: return
        val waiting = modePick.pending != null
        if (!modePick.phoneSays(m, at, System.currentTimeMillis(), re)) return
        if (waiting) WatchPrefs.setPendingMode(null)
        if (m == driveMode.value) return
        driveMode.value = m
        WatchPrefs.setDriveMode(m)
    }

    /** The mode saved from last time, and a pick the phone never got (it was away, or the watch app was closed since). */
    fun loadDriveMode() {
        if (driveMode.value == null) driveMode.value = WatchPrefs.driveMode()
        if (modePick.pending == null) WatchPrefs.pendingMode()?.let { (m, t) -> if (DriveMode.base(m) == m) modePick.pick(m, t) }
    }

    /** Picked on the watch: in use at once, phone or not. PhoneLink takes it to the phone. */
    fun pickDriveMode(mode: String) {
        if (mode !in DriveMode.ALL) return
        val t = bookmarkClock.phoneTime(System.currentTimeMillis())
        modePick.pick(mode, t)
        WatchPrefs.setPendingMode(mode to t)
        driveMode.value = mode
        WatchPrefs.setDriveMode(mode)
        SessionLog.add("mode", "$mode picked on the watch")
    }

    fun onAck(json: String) {
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        val mode = o.optString("shiftMode", shiftMode.value)
        ack.value = Ack(o.optBoolean("session"), o.optBoolean("js"), mode, o.optString("topology", ""), System.currentTimeMillis())
        shiftMode.value = mode
        if (!o.optBoolean("session")) sessionEndedAt.value = System.currentTimeMillis()
    }
}
