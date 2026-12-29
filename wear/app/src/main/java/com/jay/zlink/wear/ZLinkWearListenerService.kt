package com.jay.zlink.wear

import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject

/**
 * Woken by Play services even when the ZLink watch app is closed, for the low-rate paths only
 * (cues, cool-down prompt, session end, handshake reply). The 4 Hz telemetry frames go to the
 * open screen through PhoneLink so they can't drain the battery in the background.
 */
class ZLinkWearListenerService : WearableListenerService() {
    override fun onMessageReceived(e: MessageEvent) {
        val json = String(e.data, Charsets.UTF_8)
        WatchPrefs.init(this)
        if (LiveState.bookmarkClock.seeded == null) LiveState.bookmarkClock.seeded = WatchPrefs.clockSkew()
        LiveState.heard()
        when (e.path) {
            // shift / alert cue: CueGate (once, not stale) → ring + buzz, all inside playJson
            "/zlink/cue" -> HapticEngine.playJson(this, json)
            // driving mode picked on the phone: the watch shows and follows the same one (unless a newer pick was made here)
            "/zlink/drive_mode" -> {
                val o = try { JSONObject(json) } catch (_: Exception) { JSONObject() }
                fun time(k: String) = if (o.has(k) && !o.isNull(k)) o.optLong(k) else null
                LiveState.loadDriveMode()
                LiveState.onDriveMode(o.optString("drive"), time("at"), time("re"))
                PhoneLink(this).sendModePick() // only when a pick made here is still waiting: the phone just showed up
            }
            "/zlink/haptic_preset" -> WatchPrefs.setHapticPreset(try { JSONObject(json).optString("preset", "strong") } catch (_: Exception) { "strong" })
            // parked Test on Watch from the phone: Get Ready then Shift Now with that preset
            "/zlink/haptic_test" -> { HapticEngine.testPreset(this, (try { JSONObject(json).optString("preset") } catch (_: Exception) { "" }).ifEmpty { WatchPrefs.hapticPreset() }) }
            // the phone asks for Calibrate Shifter: a notification to tap (apps can't open themselves from the background)
            // on screen: open it straight away; otherwise a full-screen notification pops the app up (tap fallback)
            "/zlink/calibrate" -> {
                val sid = CalibRemote.guidedSid(json)
                SessionLog.add("link", if (sid != null) "phone started a guided Calibrate Shifter" else "phone asked for Calibrate Shifter")
                if (sid != null) LiveState.calibGuidedSid.value = sid
                HapticEngine.play(this, "calibLock")
                if (LiveState.onScreen.value) { WakeNotice.wakeScreen(this); LiveState.calibrateRequest.value = System.currentTimeMillis() } else WakeNotice.showCalibrate(this)
            }
            // phone-guided calibration: GO / Retry Step / Skip / Redo / Save / Cancel pressed on the phone
            "/zlink/calib_cmd" -> LiveState.calibCmd.value = System.nanoTime() to json
            // Garage health check: echo straight back so the phone can time the round trip
            "/zlink/ping" -> com.google.android.gms.wearable.Wearable.getMessageClient(this).sendMessage(e.sourceNodeId, "/zlink/pong", e.data)
            "/zlink/handshake_ack" -> LiveState.onAck(json)
            "/zlink/launch_result" -> LiveState.launch.value = LaunchState.fromJson(json)
            "/zlink/wake_session" -> WakeNotice.showUnlessOpen(this)
            "/zlink/solo_trip_ack" -> (try { JSONObject(json).optString("id") } catch (_: Exception) { "" }).takeIf { it.isNotEmpty() }?.let { SoloSync.onAck(this, it) }
            "/zlink/session" -> if (!(try { JSONObject(json).optBoolean("active") } catch (_: Exception) { false })) {
                SessionLog.add("link", "phone ended the drive session")
                LiveState.sessionEndedAt.value = System.currentTimeMillis()
                LiveState.frame.value = null
                DriveSession.check()
            }
            "/zlink/cooldown_prompt" -> {
                val sec = (try { JSONObject(json).optInt("sec", 60) } catch (_: Exception) { 60 }).coerceIn(10, 300)
                LiveState.cooldownSec.value = sec
                LiveState.cooldownUntil.value = System.currentTimeMillis() + sec * 1000L
                CooldownAlarm.schedule(this, sec)
            }
        }
    }

    /** A newer watch app streamed from the phone (see WatchUpdate). */
    override fun onChannelOpened(channel: ChannelClient.Channel) {
        if (channel.path.startsWith(WatchUpdate.PREFIX)) WatchUpdate.receive(this, channel)
    }
    override fun onInputClosed(channel: ChannelClient.Channel, closeReason: Int, appSpecificErrorCode: Int) {
        if (channel.path.startsWith(WatchUpdate.PREFIX)) WatchUpdate.received(this, channel, closeReason)
    }
}
