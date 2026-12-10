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

    fun onStart(heartRateAllowed: Boolean) {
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

    fun ping() = link.handshake()

    /** Local only: plays the selected mode's pattern so you can check strength and Do Not Disturb. */
    fun testBuzz() = HapticEngine.play(getApplication(), HapticEngine.forMode(LiveState.shiftMode.value))

    fun selectMode(mode: String) {
        link.setShiftMode(mode)
        HapticEngine.play(getApplication(), HapticEngine.forMode(mode))
        refresh()
    }

    fun bookmark() {
        link.bookmark()
        HapticEngine.play(getApplication(), "bookmark")
    }

    fun dismissCooldown() = CooldownAlarm.cancel(getApplication())

    private fun refresh() {
        val now = System.currentTimeMillis()
        val f = LiveState.frame.value
        val fresh = f != null && now - f.receivedAt < 3000 && f.receivedAt > LiveState.sessionEndedAt.value
        val cdUntil = LiveState.cooldownUntil.value
        _ui.value = WatchUi(
            now = now,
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
