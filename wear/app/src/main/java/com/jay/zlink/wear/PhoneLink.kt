package com.jay.zlink.wear

import android.content.Context
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject

/** Watch → phone messages, and live-data listening while the screen is open. */
class PhoneLink(private val context: Context) {
    private val messages = Wearable.getMessageClient(context)
    @Volatile private var nodes: List<String> = emptyList()

    private val listener = MessageClient.OnMessageReceivedListener { e ->
        LiveState.lastHeard.value = System.currentTimeMillis()
        if (e.path == "/zlink/tile") Tile.parse(String(e.data, Charsets.UTF_8))?.let { LiveState.tile.value = it }
    }

    fun start() {
        messages.addListener(listener)
        refreshNodes { send("/zlink/hello", JSONObject().put("version", BuildConfigVersion)) }
    }

    /** Re-check the Bluetooth link every few seconds while the screen is open. */
    fun poll() = refreshNodes { send("/zlink/hello", JSONObject().put("version", BuildConfigVersion)) } // doubles as "app open" ping

    fun stop() {
        messages.removeListener(listener)
    }

    fun sendHeartRate(bpm: Int) {
        send("/zlink/hr", JSONObject().put("t", System.currentTimeMillis()).put("bpm", bpm))
    }

    private fun refreshNodes(then: () -> Unit = {}) {
        Wearable.getNodeClient(context).connectedNodes
            .addOnSuccessListener { list ->
                nodes = list.map { it.id }
                LiveState.phoneName.value = list.firstOrNull()?.displayName
                LiveState.phoneChecked.value = true
                then()
            }
            .addOnFailureListener { LiveState.phoneName.value = null; LiveState.phoneChecked.value = true }
    }

    private fun send(path: String, body: JSONObject) {
        val bytes = body.toString().toByteArray(Charsets.UTF_8)
        val ids = nodes
        if (ids.isEmpty()) { refreshNodes(); return }
        ids.forEach { id -> messages.sendMessage(id, path, bytes).addOnFailureListener { nodes = emptyList() } }
    }

    private companion object { const val BuildConfigVersion = "0.1.2" }
}
