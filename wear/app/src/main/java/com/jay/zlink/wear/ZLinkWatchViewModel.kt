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
    /** driving mode picked on the phone; "auto-backroad" while a drive is live */
    val driveMode: String? = null,
    val cue: Pair<String, Long>? = null,
    val cooldownLeftSec: Int = 0,
    val cooldownTotalSec: Int = 60,
    val ambient: Boolean = false,
    val bookmarks: Int = 0,
    val wrist: WristStats = WristStats(),
    val launch: LaunchState = LaunchState(),
    val wristLive: Boolean = false,
    val gatesCalibrated: Boolean = false,
    val calibNote: String? = null,
    /** v0.8: how distinguishable the saved gate positions are (null = not calibrated) and a warning when too close. */
    val calibConfidence: Int? = null,
    val calibWarn: String? = null,
    /** Watch Ultra: the calibration wizard, the saved schema-2 profile, the cockpit and the parked recap */
    val calib: CalibUi = CalibUi(),
    val profileVersion: Int? = null,
    val profileRows: List<CalibRow> = emptyList(),
    val profileSummary: String? = null,
    val cockpit: Boolean = false,
    val link: CockpitRules.Link = CockpitRules.Link.NONE,
    val demo: Boolean = false,
    val demoCaption: String? = null,
    /** critical face (fresh verified reading over its limit), or null */
    val critical: CriticalAlert? = null,
    val recap: DriveRecap? = null,
    val moving: Boolean = false,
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
    /** calibration ended from the phone, or the car drove off: leave the wizard so the cockpit shows again */
    val closeCalib: Long = 0L,
    /** last lines of the watch session log (Settings → Session log) */
    val log: List<LogLine> = emptyList(),
    val lastCueIn: String? = null,
    val lastCueOut: String? = null,
)

/** Calibration wizard state for the screen. phase: idle | intro | pick (waiting for a gear from the phone) | ready | capturing | accepted | failed | review */
data class CalibUi(
    val phase: String = "idle",
    val step: CalibStep? = null,
    val index: Int = 0,
    val total: Int = 0,
    val captureStage: String = "",
    val holdProgress: Float = 0f,
    val message: String? = null,
    val issues: List<String> = emptyList(),
    val redoGears: List<String> = emptyList(),
    val rows: List<CalibRow> = emptyList(),
    val canSave: Boolean = false,
    val confidence: Int? = null,
    /** gates reliable / gates tested in this review ("1 / 4 GATES RELIABLE") */
    val score: Pair<Int, Int>? = null,
    val optional: Boolean = false,
    val singleGear: Boolean = false,
    /** the phone's wizard is mirroring this calibration (CalibRemote) */
    val guided: Boolean = false,
    /** gears held twice so far (phone-guided) */
    val doneGears: Int = 0,
) {
    /** A calibration is under way: the screen stays on and the wizard stays up, wrist down or not. */
    val active get() = phase != "idle" && phase != "intro"
}

/** The watch on its own: it needs a mode, because there is no phone to follow. */
val SHIFT_MODES = listOf(
    "street" to "STREET / CRUISE",
    "spirited" to "SPIRITED / CANYON",
    "track" to "TRACK / REDLINE",
    "auto" to "AUTO-SMART",
    "stealth" to "STEALTH / MUTE",
)

/** With the phone the driving mode is the phone's; the watch only chooses whether its shift buzzes play. */
val LINKED_MODES = listOf("auto" to "BUZZES ON", "stealth" to "STEALTH / MUTE")

/**
 * Gate vs. unlocked state machine and every watch → phone command. Debouncing of alerts lives
 * on the phone (it has the data) with a safety net in HapticEngine.
 */
class ZLinkWatchViewModel(app: Application) : AndroidViewModel(app) {
    private companion object { const val CALIB_IDLE_MS = 10 * 60_000L; const val DRIVE_OFF_KPH = 8.0 }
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
    private var calibNote: String? = null
    var locationAllowed = false

    fun onStart(heartRateAllowed: Boolean) {
        WatchPrefs.init(getApplication())
        if (LiveState.driveMode.value == null) LiveState.driveMode.value = WatchPrefs.driveMode()
        // a calibration saved on the watch reaches the phone even if the phone was away when it was saved
        GateCalibration.profile()?.let { p -> viewModelScope.launch { delay(4000); link.sendGateProfile(p) } }
        DriveSession.loadRecap()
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
        // left the app mid-hold: stop the 50 Hz sensors; the draft stays, and the next hold starts them again
        if (capture != null) { capture = null; calib = calib.copy(phase = "failed", holdProgress = 0f, message = "ZLink left the screen during the hold. Retry this one.") }
        stopEngine()
        ticker?.cancel(); keepAlive?.cancel()
        bio.stop()
        link.stop()
    }

    fun startHeartRate() = bio.start()

    /** PING PHONE / Retry Phone Link: restarts the 5-second probe. */
    fun ping() { probeStartedAt = System.currentTimeMillis(); link.handshake() }

    fun setLinkMode(m: String) { WatchPrefs.setLinkMode(m); refresh() }

    /** Parked Demo Drive: Ready, Shift Now, Post-Shift and Link Lost through the real cue path, no phone or car needed. */
    fun toggleDemo() { if (DemoDrive.running) DemoDrive.stop("you stopped the demo") else if (parked() || DemoDrive.running) DemoDrive.start(getApplication()); refresh() }
    /** Parked Test Haptics: READY / SHIFT NOW / URGENT with the current preset. */
    fun testSample(kind: String) { if (parked()) HapticEngine.testSample(getApplication(), kind) }
    fun dismissRecap() { LiveState.recap.value = null; WatchPrefs.setRecapJson(null); refresh() }
    fun setRingBrightness(v: String) { WatchPrefs.setRingBrightness(v); refresh() }
    fun setIntensity(v: String) { WatchPrefs.setIntensity(v); HapticEngine.play(getApplication(), "spiritedShift"); refresh() }
    fun setHapticPreset(v: String) { WatchPrefs.setHapticPreset(v); link.sendHapticPreset(v); refresh() }
    /** Get Ready then Shift Now with the current preset (parked check is in the UI: hidden while moving). */
    fun testPreset() = HapticEngine.testPreset(getApplication(), WatchPrefs.hapticPreset())
    fun setKeepScreenOn(v: Boolean) { WatchPrefs.setKeepScreenOn(v); refresh() }
    private var openCalibAt = 0L
    private var lastFresh = false
    private var closeCalibAt = 0L
    fun requestCalibration() { closeCalibAt = 0L; openCalibAt = System.currentTimeMillis(); refresh() }
    /** The screen opened Calibrate Shifter for that request (a recreated screen must not open it again). */
    fun calibOpened() { openCalibAt = 0L; calibIntro() }

    init {
        // the phone's "Calibrate watch" (Coach tab): open Calibrate Shifter right away when the app is on screen
        viewModelScope.launch { LiveState.calibrateRequest.collect { if (it > 0L) { LiveState.calibrateRequest.value = 0L; requestCalibration() } } }
        // phone-guided calibration: the phone's buttons (CalibRemote)
        viewModelScope.launch { LiveState.calibCmd.collect { c -> if (c != null) { LiveState.calibCmd.value = null; onPhoneCmd(c.second) } } }
    }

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

    /** Bookmark (button, double-press Back, stem button): brief buzz + on-screen confirmation; lands at this moment in replay. */
    fun bookmark() {
        if (WearBackgroundSessionService.solo && !_ui.value.unlocked) WearBackgroundSessionService.bookmark(getApplication())
        else if (!DemoDrive.running) LiveState.bookmarkPending.value = !link.bookmark()
        DriveSession.bookmark()
        LiveState.bookmarkAt.value = System.currentTimeMillis()
        HapticEngine.play(getApplication(), "bookmark")
        refresh()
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

    // ---- Calibrate Shifter (parked, two passes, schema-2 profile) ----
    private var calibEngine: RightWristKinematicsEngine? = null
    private var plan: List<CalibStep> = emptyList()
    private var planIdx = 0
    private val draft = LinkedHashMap<String, MutableList<CalibPass>>()
    private var base: ShifterProfile? = null
    private var capture: HoldCapture? = null
    private var calib = CalibUi()
    private var pending: CalibEvaluation? = null
    /** gates captured for the review on screen (empty = everything in the draft) */
    private var reviewTested: Set<String> = emptySet()

    /** Parked only: engine off, parking brake on. Not while the car is moving or a drive is live. */
    private fun parked() = (LiveState.frame.value?.kph ?: 0.0) <= 3.0 && !DemoDrive.running

    fun calibIntro() {
        // opened by the phone's guided wizard: go straight to the first step (or keep a calibration that's running)
        val sid = LiveState.calibGuidedSid.value
        if (sid != null) {
            if (guidedSid == sid && calib.active) { lastSentKey = null; refresh(); return }
            guidedSid = sid; lastSentKey = null
            guidedStart()
            return
        }
        guidedSid = null
        calib = CalibUi(phase = "intro"); refresh()
    }

    /** Phone-guided: nothing is captured until a gear is tapped on the phone. The saved profile stays until Save. */
    private fun guidedStart() {
        if (!parked()) { calib = CalibUi(phase = "intro", message = "Park first: calibration runs with the car stopped."); refresh(); return }
        draft.clear(); base = GateCalibration.profile(); pending = null; reviewTested = emptySet()
        plan = emptyList(); planIdx = 0
        toPick(null)
    }

    private fun toPick(msg: String?) { calib = CalibUi(phase = "pick", message = msg); refresh() }

    /** A gear tapped on the phone: the lever is already there, so record the still hold right away. */
    private fun guidedPick(key: String) {
        if (guidedSid == null || !calib.active) return
        if (!parked()) { capture = null; toPick("The car is moving. Park first, then tap the gear again."); return }
        val have = draft[key]?.size ?: 0
        val pass = CalibRemote.nextPass(have)
        if (pass <= have) draft.remove(key)
        pending = null
        calib = CalibUi(phase = "ready", step = CalibStep(key, pass))
        beginHold(needsMove = false)
    }

    /** Enough to build a profile: every gear held twice now, or taken from the saved profile. */
    private fun canReview() = guidedSid != null && draft.isNotEmpty() && calib.phase != "review" &&
        ShifterCalibration.evaluate(draft, base, "", 0L).profile != null

    /** Full calibration: Neutral, 1st–6th, Reverse (skippable), hand on wheel (skippable), twice. The saved profile stays until Save. */
    fun calibStart() {
        if (!parked()) { calib = CalibUi(phase = "intro", message = "Park first: calibration runs with the car stopped."); refresh(); return }
        draft.clear(); base = GateCalibration.profile(); pending = null; reviewTested = emptySet()
        plan = CalibrationPlan.full(reverse = true, wheel = true); planIdx = 0
        toStep(null)
    }

    /** Recalibrate one gear of the saved profile (both passes); the rest of the profile is kept. */
    fun calibRedoGear(key: String) {
        val p = GateCalibration.profile() ?: return
        if (!parked()) return
        draft.clear(); base = p; pending = null; reviewTested = setOf(key)
        plan = CalibrationPlan.redo(listOf(key)); planIdx = 0
        toStep(null, single = true)
    }

    /** Keeps the processor (and so the motion sensors) awake if lowering the wrist turns the screen off mid-hold. */
    private val awake by lazy {
        (app.getSystemService(android.content.Context.POWER_SERVICE) as android.os.PowerManager)
            .newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "zlink:calibration").apply { setReferenceCounted(false) }
    }

    private fun stopEngine() {
        calibEngine?.stop(); calibEngine = null
        if (awake.isHeld) awake.release()
    }

    /** Sensors run from the first hold until review, cancel or leaving the app. */
    private fun startEngine() {
        awake.acquire(10 * 60_000L)
        if (calibEngine != null) return
        calibEngine = RightWristKinematicsEngine(getApplication(), { _, _, _ -> }, { }).also { e ->
            e.sampleSink = { t, gyro, acc, q -> onSample(t, gyro, acc, q) }
            e.start()
        }
    }

    private fun toStep(msg: String?, single: Boolean = calib.singleGear) {
        if (planIdx >= plan.size) { review(); return }
        val st = plan[planIdx]
        calib = CalibUi(phase = "ready", step = st, index = planIdx, total = plan.size, message = msg, optional = st.key == "R" || st.key == "WHEEL", singleGear = single)
        refresh()
    }

    /** GO: hand on the knob in Neutral (gears) or at rest (Neutral / wheel), then shift and hold still. */
    fun calibGo() { calib.step?.let { beginHold(needsMove = it.needsMove) } }

    private fun beginHold(needsMove: Boolean) {
        val st = calib.step ?: return
        startEngine()
        val ref = draft["N"]?.lastOrNull()?.q ?: base?.neutral?.mean
        captureStartedAt = System.currentTimeMillis(); lastSampleAt = null
        capture = HoldCapture(needsMove, if (st.key == "N") null else ref, captureStartedAt)
        calib = calib.copy(phase = "capturing", message = null, holdProgress = 0f, captureStage = if (needsMove) "shift now" else "hold still")
        refresh()
    }

    private fun onSample(t: Long, gyro: Double, acc: Double, q: FloatArray?) {
        val c = capture ?: return
        lastSampleAt = t
        when (val r = c.feed(t, gyro, acc, q)) {
            is CaptureResult.Running -> {
                val stage = when (c.phase) { HoldCapture.Phase.WAIT_MOVE -> "shift now"; HoldCapture.Phase.MOVING -> "moving…"; HoldCapture.Phase.SETTLE -> "rest your hand"; HoldCapture.Phase.HOLD -> "hold still"; else -> "" }
                if (stage != calib.captureStage || kotlin.math.abs(c.holdProgress - calib.holdProgress) > 0.05f) { calib = calib.copy(captureStage = stage, holdProgress = c.holdProgress); refresh() }
            }
            is CaptureResult.Done -> {
                capture = null
                val st = calib.step!!
                draft.getOrPut(st.key) { ArrayList() }.let { l -> if (l.size >= st.pass) l[st.pass - 1] = r.pass else l += r.pass }
                HapticEngine.play(getApplication(), "calibLock")
                calib = calib.copy(phase = "accepted", holdProgress = 1f, message = "✓ ${st.label} locked in (pass ${st.pass})")
                // the lock reached the screen state: logged so a "never locks" report can be told apart from a UI miss
                SessionLog.add("calib", "${st.label} pass ${st.pass} locked → screen (${c.stats.line()})")
                refresh()
                viewModelScope.launch { delay(900); if (calib.phase == "accepted") { if (guidedSid != null) toPick(null) else { planIdx++; toStep(null) } } }
            }
            is CaptureResult.Failed -> {
                capture = null
                HapticEngine.play(getApplication(), "soft")
                SessionLog.add("calib", "${calib.step?.label} pass ${calib.step?.pass}: ${r.reason} · ${c.stats.line()}")
                calib = calib.copy(phase = "failed", message = r.message)
                refresh()
            }
        }
    }

    fun calibRetry() {
        val key = calib.step?.key
        if (guidedSid != null && key != null) { guidedPick(key); return }
        calib = calib.copy(phase = "ready", message = null); refresh()
    }

    /** Skip an optional step (Reverse, wheel): drops it from both passes. */
    fun calibSkip() {
        val key = calib.step?.key ?: return
        if (key != "R" && key != "WHEEL") return
        capture = null
        draft.remove(key)
        plan = plan.take(planIdx) + plan.drop(planIdx).filter { it.key != key }
        toStep("${CalibIssue.name(key)} skipped")
    }

    private fun review() {
        capture = null
        stopEngine()
        val ev = ShifterCalibration.evaluate(draft, base, android.os.Build.MODEL ?: "watch", System.currentTimeMillis())
        pending = ev
        val rows = ev.profile?.let { CalibReview.rows(it) } ?: emptyList()
        // tested in this review = captured since the last review (a full round, Redo Flagged or one gear)
        reviewTested = if (reviewTested.isEmpty()) draft.keys.toSet() else reviewTested
        calib = CalibUi(
            phase = "review", issues = ev.issues.map { it.text }, redoGears = ev.issues.flatMap { it.gears }.distinct(),
            rows = rows, canSave = ev.profile != null, confidence = ev.profile?.confidence,
            score = if (ev.profile != null) CalibReview.score(rows, reviewTested) else null,
            singleGear = calib.singleGear,
        )
        refresh()
    }

    /** Redo only the flagged gears (both passes); everything else in the draft is kept. */
    fun calibRedoFlagged() {
        val keys = calib.redoGears
        if (keys.isEmpty()) return
        keys.forEach { draft.remove(it) }
        reviewTested = keys.toSet()
        if (guidedSid != null) { toPick("Hold these twice each again: ${keys.joinToString(", ") { CalibIssue.name(it) }}"); return }
        plan = CalibrationPlan.redo(keys); planIdx = 0
        toStep(null)
    }

    fun calibSave() {
        val p = pending?.profile ?: return
        GateCalibration.save(p)
        link.sendGateProfile(p)
        guidedSid?.let { sid -> sendGuided(sid, "saved", savedVersion = p.version); guidedSid = null; LiveState.calibGuidedSid.value = null }
        SessionLog.add("calib", "shifter profile saved: ${CalibReview.summary(p)}")
        calibNote = "Saved profile v${p.version} · ${CalibReview.scoreText(CalibReview.score(CalibReview.rows(p), CalibReview.rows(p).map { it.key }.toSet())).lowercase()}"
        calib = CalibUi(); pending = null; draft.clear()
        refresh()
    }

    /** Cancel: the draft is thrown away and the previous profile stays in use. */
    fun calibCancel() {
        guidedSid?.let { sid -> sendGuided(sid, "cancelled"); guidedSid = null; LiveState.calibGuidedSid.value = null }
        capture = null
        stopEngine()
        val had = calib.phase != "idle" && calib.phase != "intro"
        calib = CalibUi(); pending = null; draft.clear()
        if (had) calibNote = GateCalibration.profile()?.let { "Cancelled. Profile v${it.version} kept." } ?: "Cancelled. Nothing saved."
        refresh()
    }

    fun clearCalibration() {
        GateCalibration.clear(); link.sendGateProfile(null)
        SessionLog.add("calib", "shifter profile reset")
        calibNote = "Shifter profile reset"; refresh()
    }

    // ---- phone-guided calibration (CalibRemote): same flow, the phone mirrors it and can press the buttons ----
    private var guidedSid: String? = null
    private var seq = 0L
    private var lastSentKey: String? = null
    private var lastSentProgress = 0f
    private var lastSentAt = 0L
    private var captureStartedAt = 0L
    private var lastSampleAt: Long? = null
    private var seenCalib: CalibUi? = null
    private var seenCalibAt = 0L

    private fun onPhoneCmd(json: String) {
        val c = CalibRemote.parseCmd(json) ?: return
        if (c.sid != guidedSid && c.sid != LiveState.calibGuidedSid.value) return // an old wizard on the phone
        SessionLog.add("calib", "phone pressed ${c.cmd}${c.key?.let { " $it" } ?: ""}")
        when (c.cmd) {
            "pick" -> c.key?.let { guidedPick(it) }
            "review" -> if (canReview()) { reviewTested = draft.keys.toSet(); review() }
            "go" -> if (calib.phase == "ready") calibGo()
            "retry" -> if (calib.phase == "failed" || calib.phase == "capturing") { capture = null; calibRetry() }
            "skip" -> calibSkip()
            "redo" -> calibRedoFlagged()
            // the wizard on the wrist has nothing left to show: Dec 25, it stayed up over the cockpit for the drive
            "save" -> { val saved = pending?.profile != null; calibSave(); if (saved) closeWizard() }
            "cancel" -> { calibCancel(); closeWizard() }
            "ping" -> { lastSentKey = null; refresh() }
        }
    }

    private fun closeWizard() { closeCalibAt = System.currentTimeMillis(); refresh() }

    private fun doneSteps(): List<String> = draft.flatMap { (k, l) -> l.indices.map { "$k:${it + 1}" } }

    private fun sendGuided(sid: String, phase: String, savedVersion: Int? = null) {
        val st = calib.step
        link.send(CalibRemote.STATE_PATH, CalibRemote.state(
            sid, CalibRemote.nextSeq(seq, System.currentTimeMillis()).also { seq = it }, phase, st?.key, st?.pass, st?.label, calib.index, calib.total, calib.captureStage, calib.holdProgress,
            calib.message, calib.issues, calib.redoGears, calib.canSave, doneSteps(), calib.optional,
            savedVersion, base?.version ?: GateCalibration.profile()?.version, parked(), System.currentTimeMillis(), canReview(),
        ))
        lastSentAt = System.currentTimeMillis()
    }

    /** every refresh (200 ms): stuck-sensor watchdog, then mirror the wizard to the phone when something changed */
    private fun calibTick(now: Long) {
        if (capture != null && calib.phase == "capturing") {
            CaptureWatchdog.check(captureStartedAt, lastSampleAt, now)?.let { f ->
                capture = null
                SessionLog.add("calib", "${calib.step?.label} pass ${calib.step?.pass}: ${f.reason}")
                HapticEngine.play(getApplication(), "soft")
                calib = calib.copy(phase = "failed", message = f.message)
            }
        }
        // walked away: don't hold the screen on for ever
        if (calib != seenCalib) { seenCalib = calib; seenCalibAt = now }
        if (calib.active && now - seenCalibAt > CALIB_IDLE_MS) { SessionLog.add("calib", "nothing pressed for 10 min: cancelled"); calibCancel(); return }
        // driving off ends it: the drive cockpit matters more than an open wizard (also the intro page, which holds nothing)
        if (calib.phase != "idle" && (LiveState.frame.value?.takeIf { now - it.receivedAt < 3_000 }?.kph ?: 0.0) > DRIVE_OFF_KPH) {
            SessionLog.add("calib", "the car is driving: calibration closed"); calibCancel(); closeWizard(); return
        }
        val sid = guidedSid ?: return
        if (calib.phase == "idle") return
        val key = listOf(calib.phase, calib.step?.key, calib.step?.pass, calib.index, calib.captureStage, calib.message, calib.issues.size, calib.canSave).joinToString("|")
        if (CalibRemote.shouldSend(lastSentKey, key, lastSentProgress, calib.holdProgress, lastSentAt, now)) {
            lastSentKey = key; lastSentProgress = calib.holdProgress
            sendGuided(sid, if (calib.phase == "intro") "blocked" else calib.phase)
        }
    }

    fun dismissCooldown() = CooldownAlarm.cancel(getApplication())

    private fun refresh() {
        val now = System.currentTimeMillis()
        calibTick(now)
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
        val demo = DemoDrive.running
        val cl = LiveState.link(now)
        if (fresh != lastFresh && !demo) { SessionLog.add("link", if (fresh) "drive live: phone frames arriving" else if (cl == CockpitRules.Link.LOST) "LINK LOST: no fresh phone frames" else "no fresh phone frames (gate)"); lastFresh = fresh }
        DriveSession.check(now)
        // phone unreachable for 5 s in auto mode: record on the watch instead of waiting on the gate
        if (!demo && d.startSolo && (locationAllowed || WatchPrefs.directObd()) && now - lastSoloTry > 15_000) {
            lastSoloTry = now
            WearBackgroundSessionService.start(getApplication())
        }
        // phone is back with a live session: switch the background service to linked mode
        // (closes the solo trip, which then syncs; keeps HR + wrist kinematics running screen-off)
        if (!demo && linked && fresh && !WearBackgroundSessionService.linked && now - lastLinkedTry > 30_000) {
            lastLinkedTry = now
            WearBackgroundSessionService.startLinked(getApplication())
        } else if (!demo && linked && !fresh && WearBackgroundSessionService.solo) WearBackgroundSessionService.stop(getApplication(), "phone back, no live drive")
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
            unlocked = fresh && !demo,
            frame = if (fresh) f else null, // never show stale telemetry
            phoneName = LiveState.phoneName.value,
            phoneHasApp = LiveState.phoneHasApp.value,
            phoneChecked = LiveState.phoneChecked.value,
            ack = LiveState.ack.value,
            lastHeard = LiveState.lastHeard.value,
            heartRate = LiveState.heartRate.value,
            shiftMode = LiveState.shiftMode.value,
            driveMode = (if (fresh) f?.drive?.takeIf { DriveMode.base(it) != null } else null) ?: LiveState.driveMode.value,
            cue = LiveState.cue.value,
            cooldownLeftSec = if (cdUntil > now) ((cdUntil - now + 999) / 1000).toInt() else 0,
            cooldownTotalSec = LiveState.cooldownSec.value,
            ambient = LiveState.ambient.value,
            bookmarks = LiveState.bookmarks.value,
            wrist = LiveState.wrist.value,
            launch = LiveState.launch.value,
            wristLive = WearBackgroundSessionService.running,
            gatesCalibrated = GateCalibration.gates().isNotEmpty(),
            calibNote = calibNote,
            calibConfidence = GateCalibration.profile()?.confidence ?: GateCalibration.gates().takeIf { it.isNotEmpty() }?.let { WristKinematicsCore.calibrationConfidence(it).pct },
            calibWarn = if (GateCalibration.profile() != null) null else GateCalibration.gates().takeIf { it.isNotEmpty() }?.let { WristKinematicsCore.calibrationConfidence(it).warn },
            calib = if (guidedSid != null) calib.copy(guided = true, doneGears = draft.count { it.value.size >= 2 }) else calib,
            profileVersion = GateCalibration.profile()?.version,
            profileRows = GateCalibration.profile()?.let { CalibReview.rows(it) } ?: emptyList(),
            profileSummary = GateCalibration.profile()?.let { CalibReview.summary(it) },
            cockpit = demo || cl != CockpitRules.Link.NONE,
            link = cl,
            demo = demo,
            demoCaption = DemoDrive.caption,
            critical = LiveState.criticalWatch.update(cl, f),
            recap = LiveState.recap.value,
            moving = (f?.kph ?: 0.0) > 3.0 && fresh,
            directObd = WatchPrefs.directObd(),
            obdStatus = LiveState.obdStatus.value,
            obdRpm = if (obdLive) LiveState.obdFrame.value?.first else null,
            obdKph = if (obdLive) LiveState.obdFrame.value?.second else null,
            ringBrightness = WatchPrefs.ringBrightness(),
            hapticPreset = WatchPrefs.hapticPreset(),
            keepScreenOn = WatchPrefs.keepScreenOn(),
            openCalib = openCalibAt, closeCalib = closeCalibAt,
            log = SessionLog.recent(12),
            lastCueIn = SessionLog.lastCueReceived,
            lastCueOut = SessionLog.lastCuePlayed,
        )
    }

    override fun onCleared() {
        if (calib.active) calibCancel() // closed for good: the phone hears "cancelled" instead of silence
        onStop()
    }
}
