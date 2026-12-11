package com.jay.zlinkwear

import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import java.io.File
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject

/** Background receiver for everything the watch sends. Declared in this module's manifest. */
class ZLinkPhoneWearableService : WearableListenerService() {
  override fun onMessageReceived(e: MessageEvent) {
    val json = String(e.data, Charsets.UTF_8)
    when (e.path) {
      "/zlink/handshake", "/zlink/hello" -> {
        // watch 0.8+ sends its build (versionCode) so the phone knows when to push a watch update
        (try { JSONObject(json).optLong("build", -1L) } catch (_: Exception) { -1L }).takeIf { it > 0 }?.let { ZLinkBridge.setWatchBuild(this, it) }
        ZLinkBridge.ack(this, e.sourceNodeId)
      }
      "/zlink/set_shift_mode" -> {
        val mode = try { JSONObject(json).optString("mode") } catch (_: Exception) { "" }
        ZLinkBridge.setShiftMode(this, mode)
        ZLinkBridge.ack(this, e.sourceNodeId) // confirm back to the watch
      }
    }
    if (e.path.startsWith("/zlink/")) ZLinkBridge.dispatch(e.path, json)
  }

  /** A solo trip streamed from the watch: save it to the inbox, then tell JS (or JS finds it at next start). */
  override fun onChannelOpened(channel: ChannelClient.Channel) {
    val path = channel.path
    if (!path.startsWith("/zlink/solo_trip/")) return
    val id = path.substringAfterLast('/').filter { it.isDigit() }.ifEmpty { System.currentTimeMillis().toString() }
    val client = Wearable.getChannelClient(this)
    val inbox = File(filesDir, "solo_inbox").apply { mkdirs() }
    client.getInputStream(channel).addOnSuccessListener { input ->
      Thread {
        try {
          val tmp = File(inbox, "$id.part")
          input.use { i -> tmp.outputStream().use { i.copyTo(it) } }
          val done = File(inbox, "$id.jsonl")
          tmp.renameTo(done)
          ZLinkBridge.dispatch("/zlink/solo_trip", "{\"id\":\"$id\"}")
        } catch (_: Exception) {
        } finally {
          client.close(channel)
        }
      }.start()
    }
  }
}
