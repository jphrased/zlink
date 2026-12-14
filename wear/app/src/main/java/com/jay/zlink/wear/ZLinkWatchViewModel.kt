package com.jay.zlink.wear

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

data class WatchUi(
    val now: Long = 0L,
    val topology: String = Topology.GATE,
    val linkMode: String = "auto",
    val intensity: String = "medium",
    val probing: Boolean = true,
    val solo: SoloStats = SoloStats(),
    val pendingSync: Int = 0,
    val syncNote: String? = null,
    val locationAllowed: Boolean = false,
    /** Gate open: fresh frames (< 3 s) from a live or simulated session. */
    val unlocked: Boolean = false,
    val frame: TelemetryFrame? = null,
    val phoneName: String? = null,
    val phoneHasApp: Boolean? = null,
    val phoneChecked: Boolean = false,
    val ack: Ack? = null,
    val lastHeard: Long? = null,
    val heartRate: Int? = null,
    val shiftMode: String = "auto",
    val cue: Pair<String, Long>? = null,
    val cooldownLeftSec: Int = 0,
    val cooldownTotalSec: Int = 60,
    val ambient: Boolean = false,
    val bookmarks: Int = 0,
    val wrist: WristStats = WristStats(),
    val launch: LaunchState = LaunchState(),
    val wristLive: Boolean = false,
    val gatesCalibrated: Boolean = false,
    val calibStep: Int = -1,          // index into GateCalibration.STEPS, -1 = not calibrating
    val calibCapturing: Boolean = false,
    val calibNote: String? = null,
    /** v0.8: how distinguishable the saved gate positions are (null = not calibrated) and a warning when too close. */
    val calibConfidence: Int? = null,
    val calibWarn: String? = null,
    val directObd: Boolean = false,
    val obdStatus: String? = null,
    val obdRpm: Double? = null,
    val obdKph: Double? = null,
    /** v0.9 shift-light ring brightness: auto | full | night */
    val ringBrightness: String = "auto",
    /** v1.0: shift buzz preset (standard | strong | triple) and keep-screen-on in the cockpit */
    val hapticPreset: String = "strong",
    val keepScreenOn: Boolean = true,
    /** the phone (or the notification) asked to open Calibrate Shifter */
    val openCalib: Long = 0L,
    /** last lines of the watch session log (Settings → Session log) */
    val log: List<LogLine> = emptyList(),
    val lastCueIn: String? = null,
    val lastCueOut: String? = null,
)

val SHIFT_MODES = listOf(
    "street" to "STREET / CRUISE",
    "spirited" to "SPIRITED / CANYON",
    "track" to "TRACK / REDLINE",
    "auto" to "AUTO-SMART",
    "stealth" to "STEALTH / MUTE",
)

/**
 * Gate vs. unlocked state machine and every watch → phone command. Debouncing of alerts lives
 * on the phone (it has the data) with a safety net in HapticEngine.
 */
class ZLinkWatchViewModel(app: Application) : AndroidViewModel(app) {
    private val link = PhoneLink(app)
    private val bio = DriverBiometricsManager(app) { link.sendHeartRate(it) }
    private val _ui = MutableStateFlow(WatchUi())
    val ui: StateFlow<WatchUi> = _ui
    private var ticker: Job? = null
    private var keepAlive: Job? = null
    private var probeStartedAt = System.currentTimeMillis()
    private var lastSyncTry = 0L
    private var lastLinkedTry = 0L
    private var lastSoloTry = 0L
    private var calibEngine: RightWristKinematicsEngine? = null
    private val captured = HashMap<String, FloatArray>()
    private var calibStep = -1
    private var calibCapturing = false
    private var calibNote: String? = null
    var locationAllowed = false

    fun onStart(heartRateAllowed: Boolean) {
        WatchPrefs.init(getApplication())
        // a calibration saved on the watch reaches the phone even if the phone was away when it was saved
        if (GateCalibration.gates().isNotEmpty()) viewModelScope.launch { delay(4000); val g = GateCalibration.gates(); link.sendGateProfile(g, WristKinematicsCore.calibrationConfidence(g).pct) }
        probeStartedAt = System.currentTimeMillis()
        link.start()
        if (heartRateAllowed) bio.start()
        ticker?.cancel()
        ticker = viewModelScope.launch {
            while (true) {
                refresh()
                delay(if (LiveState.ambient.value) 1000 else 200) // slow redraws when the wrist is down
            }
        }
        // re-handshake every 10 s while open: wakes the phone side and doubles as "watch app open"
        keepAlive?.cancel()
        keepAlive = viewModelScope.launch { while (true) { delay(10_000); link.handshake() } }
    }

    fun onStop() {
        ticker?.cancel(); keepAlive?.cancel()
        bio.stop()
        link.stop()
    }

    fun startHeartRate() = bio.start()

    /** PING PHONE / Retry Phone Link: restarts the 5-second probe. */
    fun ping() { probeStartedAt = System.currentTimeMillis(); link.handshake() }

    fun setLinkMode(m: String) { WatchPrefs.setLinkMode(m); refresh() }

    /** Indoor check of every ring colour and buzz, no phone or car needed. */
    fun toggleShiftPreview() { if (ShiftLightPreview.running) ShiftLightPreview.stop() else ShiftLightPreview.start(getApplication(), viewModelScope); refresh() }
    fun setRingBrightness(v: String) { WatchPrefs.setRingBrightness(v); refresh() }
    fun setIntensity(v: String) { WatchPrefs.setIntensity(v); HapticEngine.play(getApplication(), "spiritedShift"); refresh() }
    fun setHapticPreset(v: String) { WatchPrefs.setHapticPreset(v); testPreset(); refresh() }
    /** Get Ready then Shift Now with the current preset (parked check is in the UI: hidden while moving). */
    fun testPreset() = HapticEngine.testPreset(getApplication(), WatchPrefs.hapticPreset())
    fun setKeepScreenOn(v: Boolean) { WatchPrefs.setKeepScreenOn(v); refresh() }
    private var openCalibAt = 0L
    private var lastFresh = false
    fun requestCalibration() { openCalibAt = System.currentTimeMillis(); refresh() }

    /** Manual mode: start solo on demand. */
    fun startSolo() { if (locationAllowed || WatchPrefs.directObd()) WearBackgroundSessionService.start(getApplication()) }
    fun endSolo() = WearBackgroundSessionService.stop(getApplication(), "you ended solo mode")

    /** Local only: plays the selected mode's pattern so you can check strength and Do Not Disturb. */
    fun testBuzz() = HapticEngine.play(getApplication(), HapticEngine.forMode(LiveState.shiftMode.value))

    fun selectMode(mode: String) {
        link.setShiftMode(mode)
        HapticEngine.play(getApplication(), HapticEngine.forMode(mode))
        refresh()
    }

    fun bookmark() {
        if (WearBackgroundSessionService.solo && !_ui.value.unlocked) WearBackgroundSessionService.bookmark(getApplication())
        else link.bookmark()
        HapticEngine.play(getApplication(), "bookmark")
    }

    /**
     * MARK ISSUE (button or triple-press Back). Linked: the phone logs it into the drive black box with rpm /
     * gear / boost. Solo (no phone to read the car): it becomes a bookmark in the watch trip instead.
     */
    fun markIssue() {
        if (WearBackgroundSessionService.solo && !_ui.value.unlocked) WearBackgroundSessionService.bookmark(getApplication())
        else link.markIssue()
        HapticEngine.play(getApplication(), "bookmark")
        viewModelScope.launch { delay(250); HapticEngine.play(getApplication(), "bookmark") } // double tick: tells it apart from a bookmark
    }

    /** Launch timer (Track mode, stopped). Linked: the phone runs it. Solo: the watch does. */
    fun armLaunch() {
        if (WearBackgroundSessionService.solo && !_ui.value.unlocked) WearBackgroundSessionService.launch(getApplication())
        else link.armLaunch()
    }
    fun clearLaunch() { LiveState.launch.value = LaunchState() }

    fun setDirectObd(on: Boolean) {
        WatchPrefs.setDirectObd(on)
        // restart the solo service so it picks the adapter up (or lets go of it)
        if (WearBackgroundSessionService.solo) { WearBackgroundSessionService.stop(getApplication(), "direct OBD switched"); lastSoloTry = 0L }
        refresh()
    }

    // ---- gate calibration wizard: WHEEL, 1–6, R; hold each position 1.5 s ----
    fun startCalibration() {
        captured.clear()
        calibStep = 0; calibCapturing = false; calibNote = null
        calibEngine?.stop()
        calibEngine = RightWristKinematicsEngine(getApplication(), { _, _, _ -> }, { }).also { it.start() }
        refresh()
    }

    fun captureStep() {
        val eng = calibEngine ?: return
        if (calibCapturing || calibStep < 0) return
        calibCapturing = true
        eng.beginCapture()
        refresh()
        viewModelScope.launch {
            delay(1500)
            val hold = eng.endCaptureHold()
            calibCapturing = false
            val key = GateCalibration.STEPS[calibStep]
            val q = hold?.let { WristKinematicsCore.averageQuaternion(it) }
            if (q == null) { calibNote = "No orientation data, try again"; HapticEngine.play(getApplication(), "soft"); refresh(); return@launch }
            val spread = WristKinematicsCore.holdSpreadDeg(hold, q)
            if (spread > WristKinematicsCore.HOLD_MAX_SPREAD_DEG) { calibNote = "Hand moved (${spread.toInt()}°). Hold still and capture again"; HapticEngine.play(getApplication(), "soft"); refresh(); return@launch }
            captured[key] = q
            HapticEngine.play(getApplication(), "calibLock") // locked in
            calibNote = null
            if (calibStep >= GateCalibration.STEPS.size - 1) {
                GateCalibration.save(HashMap(captured))
                val c = WristKinematicsCore.calibrationConfidence(captured)
                calibNote = "Saved ${captured.size} positions · confidence ${c.pct}%"
                if (c.warn != null) HapticEngine.play(getApplication(), "soft")
                link.sendGateProfile(captured, c.pct)
                SessionLog.add("calib", "shifter calibration saved: ${captured.size} positions, confidence ${c.pct}%")
                stopCalibration(keepNote = true)
            } else calibStep++
            refresh()
        }
    }

    fun stopCalibration(keepNote: Boolean = false) {
        calibEngine?.stop(); calibEngine = null
        calibStep = -1; calibCapturing = false
        if (!keepNote) calibNote = null
        refresh()
    }

    fun clearCalibration() { GateCalibration.clear(); link.sendGateProfile(emptyMap(), null); calibNote = "Gate calibration cleared"; refresh() }

    fun dismissCooldown() = CooldownAlarm.cancel(getApplication())

    private fun refresh() {
        val now = System.currentTimeMillis()
        val f = LiveState.frame.value
        val cdUntil = LiveState.cooldownUntil.value
        val ack = LiveState.ack.value
        val mode = WatchPrefs.linkMode()
        val d = LinkRules.decide(LinkRules.Input(
            now = now, ackAt = ack?.at, ackTopology = ack?.topology,
            frameReceivedAt = f?.receivedAt, sessionEndedAt = LiveState.sessionEndedAt.value,
            probeStartedAt = probeStartedAt, mode = mode,
            soloRunning = WearBackgroundSessionService.solo, obdAt = LiveState.obdAt.value,
        ))
        val fresh = d.unlocked
        val linked = d.linked
        val probing = d.probing
        val obdLive = d.obdLive
        val topology = d.topology
        if (fresh != lastFresh) { SessionLog.add("link", if (fresh) "drive live: phone frames arriving" else "no fresh phone frames (gate)"); lastFresh = fresh }
        // phone unreachable for 5 s in auto mode: record on the watch instead of waiting on the gate
        if (d.startSolo && (locationAllowed || WatchPrefs.directObd()) && now - lastSoloTry > 15_000) {
            lastSoloTry = now
            WearBackgroundSessionService.start(getApplication())
        }
        // phone is back with a live session: switch the background service to linked mode
        // (closes the solo trip, which then syncs; keeps HR + wrist kinematics running screen-off)
        if (linked && fresh && !WearBackgroundSessionService.linked && now - lastLinkedTry > 30_000) {
            lastLinkedTry = now
            WearBackgroundSessionService.startLinked(getApplication())
        } else if (linked && !fresh && WearBackgroundSessionService.solo) WearBackgroundSessionService.stop(getApplication(), "phone back, no live drive")
        if (linked && now - lastSyncTry > 30_000) { lastSyncTry = now; SoloSync.trySync(getApplication()) }
        _ui.value = WatchUi(
            now = now,
            topology = topology,
            linkMode = mode,
            intensity = WatchPrefs.intensity(getApplication()),
            probing = probing,
            solo = LiveState.solo.value,
            pendingSync = LiveState.pendingSync.value,
            syncNote = LiveState.syncNote.value,
            locationAllowed = locationAllowed,
            unlocked = fresh,
            frame = if (fresh) f else null, // never show stale telemetry
            phoneName = LiveState.phoneName.value,
            phoneHasApp = LiveState.phoneHasApp.value,
            phoneChecked = LiveState.phoneChecked.value,
            ack = LiveState.ack.value,
            lastHeard = LiveState.lastHeard.value,
            heartRate = LiveState.heartRate.value,
            shiftMode = LiveState.shiftMode.value,
            cue = LiveState.cue.value,
            cooldownLeftSec = if (cdUntil > now) ((cdUntil - now + 999) / 1000).toInt() else 0,
            cooldownTotalSec = LiveState.cooldownSec.value,
            ambient = LiveState.ambient.value,
            bookmarks = LiveState.bookmarks.value,
            wrist = LiveState.wrist.value,
            launch = LiveState.launch.value,
            wristLive = WearBackgroundSessionService.running,
            gatesCalibrated = GateCalibration.gates().isNotEmpty(),
            calibStep = calibStep,
            calibCapturing = calibCapturing,
            calibNote = calibNote,
            calibConfidence = GateCalibration.gates().takeIf { it.isNotEmpty() }?.let { WristKinematicsCore.calibrationConfidence(it).pct },
            calibWarn = GateCalibration.gates().takeIf { it.isNotEmpty() }?.let { WristKinematicsCore.calibrationConfidence(it).warn },
            directObd = WatchPrefs.directObd(),
            obdStatus = LiveState.obdStatus.value,
            obdRpm = if (obdLive) LiveState.obdFrame.value?.first else null,
            obdKph = if (obdLive) LiveState.obdFrame.value?.second else null,
            ringBrightness = WatchPrefs.ringBrightness(),
            hapticPreset = WatchPrefs.hapticPreset(),
            keepScreenOn = WatchPrefs.keepScreenOn(),
            openCalib = openCalibAt,
            log = SessionLog.recent(12),
            lastCueIn = SessionLog.lastCueReceived,
            lastCueOut = SessionLog.lastCuePlayed,
        )
    }

    override fun onCleared() { calibEngine?.stop(); onStop() }
}
