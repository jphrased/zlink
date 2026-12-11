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
        LiveState.heard()
        when (e.path) {
            "/zlink/cue" -> { LiveState.onShiftCue(json); HapticEngine.playJson(this, json) }
            // Garage health check: echo straight back so the phone can time the round trip
            "/zlink/ping" -> com.google.android.gms.wearable.Wearable.getMessageClient(this).sendMessage(e.sourceNodeId, "/zlink/pong", e.data)
            "/zlink/handshake_ack" -> LiveState.onAck(json)
            "/zlink/launch_result" -> LiveState.launch.value = LaunchState.fromJson(json)
            "/zlink/wake_session" -> WakeNotice.show(this)
            "/zlink/solo_trip_ack" -> (try { JSONObject(json).optString("id") } catch (_: Exception) { "" }).takeIf { it.isNotEmpty() }?.let { SoloSync.onAck(this, it) }
            "/zlink/session" -> if (!(try { JSONObject(json).optBoolean("active") } catch (_: Exception) { false })) {
                LiveState.sessionEndedAt.value = System.currentTimeMillis()
                LiveState.frame.value = null
            }
            "/zlink/cooldown_prompt" -> {
                val sec = (try { JSONObject(json).optInt("sec", 60) } catch (_: Exception) { 60 }).coerceIn(10, 300)
                LiveState.cooldownSec.value = sec
                LiveState.cooldownUntil.value = System.currentTimeMillis() + sec * 1000L
                HapticEngine.play(this, "soft")
                CooldownAlarm.schedule(this, sec)
            }
        }
    }

    /** A newer watch app streamed from the phone (see WatchUpdate). */
    override fun onChannelOpened(channel: ChannelClient.Channel) {
        if (channel.path.startsWith(WatchUpdate.PREFIX)) WatchUpdate.receive(this, channel)
    }
}
