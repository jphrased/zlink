package com.jay.zlink.wear

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** The six ways ZLink can be wired up (the phone decides the first four; the watch the last two). */
object Topology {
    const val FULL_TRIO = "FULL_TRIO"                 // phone + watch + OBD-II
    const val PHONE_OBD = "PHONE_OBD"                 // phone + OBD-II, no watch (never seen on the watch)
    const val PHONE_WATCH_FUSION = "PHONE_WATCH_FUSION" // phone + watch, no OBD-II
    const val PHONE_STANDALONE = "PHONE_STANDALONE"   // phone only (never seen on the watch)
    const val WATCH_STANDALONE = "WATCH_STANDALONE"   // watch alone: own GPS + HR, syncs later
    const val WATCH_DIRECT_OBD = "WATCH_DIRECT_OBD"   // watch + BLE OBD-II (experimental)
    const val GATE = "GATE"                           // probing, or manual mode waiting for you

    fun label(t: String) = when (t) {
        FULL_TRIO -> "PHONE + WATCH + OBD"
        PHONE_WATCH_FUSION -> "PHONE + WATCH"
        WATCH_STANDALONE -> "⌚ SOLO MODE (LTE/GPS)"
        WATCH_DIRECT_OBD -> "⌚ DIRECT OBD"
        PHONE_OBD, PHONE_STANDALONE -> "PHONE"
        else -> "LINKING…"
    }
}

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
    var locationAllowed = false

    fun onStart(heartRateAllowed: Boolean) {
        WatchPrefs.init(getApplication())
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
    fun setIntensity(v: String) { WatchPrefs.setIntensity(v); HapticEngine.play(getApplication(), "spiritedShift"); refresh() }

    /** Manual mode: start solo on demand. */
    fun startSolo() { if (locationAllowed) WearBackgroundSessionService.start(getApplication()) }
    fun endSolo() = WearBackgroundSessionService.stop(getApplication())

    /** Local only: plays the selected mode's pattern so you can check strength and Do Not Disturb. */
    fun testBuzz() = HapticEngine.play(getApplication(), HapticEngine.forMode(LiveState.shiftMode.value))

    fun selectMode(mode: String) {
        link.setShiftMode(mode)
        HapticEngine.play(getApplication(), HapticEngine.forMode(mode))
        refresh()
    }

    fun bookmark() {
        if (WearBackgroundSessionService.running && _ui.value.topology == Topology.WATCH_STANDALONE) WearBackgroundSessionService.bookmark(getApplication())
        else link.bookmark()
        HapticEngine.play(getApplication(), "bookmark")
    }

    fun dismissCooldown() = CooldownAlarm.cancel(getApplication())

    private fun refresh() {
        val now = System.currentTimeMillis()
        val f = LiveState.frame.value
        val fresh = f != null && now - f.receivedAt < 3000 && f.receivedAt > LiveState.sessionEndedAt.value
        val cdUntil = LiveState.cooldownUntil.value
        val ack = LiveState.ack.value
        val linked = ack != null && now - ack.at < 25_000 // keepalive runs every 10 s
        val mode = WatchPrefs.linkMode()
        val probing = !linked && now - probeStartedAt < 5_000
        val topology = when {
            linked -> ack!!.topology.ifEmpty { Topology.PHONE_WATCH_FUSION }
            WearBackgroundSessionService.running -> Topology.WATCH_STANDALONE
            mode == "auto" && !probing -> Topology.WATCH_STANDALONE
            else -> Topology.GATE
        }
        // phone unreachable for 5 s in auto mode: record on the watch instead of waiting on the gate
        if (topology == Topology.WATCH_STANDALONE && !WearBackgroundSessionService.running && mode == "auto" && locationAllowed) {
            WearBackgroundSessionService.start(getApplication())
        }
        // phone is back: close the solo trip (it syncs) and push anything still waiting
        if (linked && WearBackgroundSessionService.running) WearBackgroundSessionService.stop(getApplication())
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
        )
    }

    override fun onCleared() { onStop() }
}
