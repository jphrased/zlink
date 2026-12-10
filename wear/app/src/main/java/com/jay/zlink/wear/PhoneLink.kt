package com.jay.zlink.wear

import android.content.Context
import android.net.Uri
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject

/**
 * Watch → phone commands and live-frame listening while the screen is open.
 *
 * Node discovery: the phone app advertises the "zlink_phone" capability, so CapabilityClient
 * returns only nodes that actually run ZLink (not, say, a second watch or a tablet paired to
 * the same account). Among those we prefer the nearby one (directly connected over Bluetooth).
 * Plain NodeClient is the fallback for older phone builds that don't advertise it.
 */
class PhoneLink(private val context: Context) {
    private val messages = Wearable.getMessageClient(context)
    private val data = Wearable.getDataClient(context)
    @Volatile private var target: String? = null

    private val listener = MessageClient.OnMessageReceivedListener { e ->
        if (e.path == "/zlink/telemetry_frame") {
            LiveState.heard()
            TelemetryFrame.parse(String(e.data, Charsets.UTF_8))?.let {
                LiveState.frame.value = it
                if (it.mode != LiveState.shiftMode.value) LiveState.shiftMode.value = it.mode
            }
        }
    }

    private val dataListener = DataClient.OnDataChangedListener { events: DataEventBuffer ->
        events.forEach { ev -> if (ev.dataItem.uri.path == "/zlink/shift_state") readShift(ev.dataItem) }
        events.release()
    }

    fun start() {
        messages.addListener(listener)
        data.addListener(dataListener)
        // shift mode last set on the phone (DataItem survives disconnects)
        data.getDataItems(Uri.parse("wear://*/zlink/shift_state")).addOnSuccessListener { buf ->
            buf.forEach { readShift(it) }
            buf.release()
        }
        handshake()
    }

    fun stop() {
        messages.removeListener(listener)
        data.removeListener(dataListener)
    }

    /** Find the phone, then ping it. The phone answers natively with /zlink/handshake_ack. */
    fun handshake() = discover { send("/zlink/handshake", JSONObject().put("v", VERSION)) }

    fun setShiftMode(mode: String) {
        LiveState.shiftMode.value = mode
        send("/zlink/set_shift_mode", JSONObject().put("mode", mode).put("t", System.currentTimeMillis()))
    }

    fun bookmark() {
        LiveState.bookmarks.value += 1
        send("/zlink/bookmark_event", JSONObject().put("t", System.currentTimeMillis()))
    }

    fun sendHeartRate(bpm: Int) {
        send("/zlink/driver_biometrics", JSONObject().put("t", System.currentTimeMillis()).put("bpm", bpm))
    }

    private fun readShift(item: com.google.android.gms.wearable.DataItem) {
        val m = DataMapItem.fromDataItem(item).dataMap.getString("mode") ?: return
        LiveState.shiftMode.value = m
    }

    private fun pick(nodes: Collection<Node>): Node? = nodes.firstOrNull { it.isNearby } ?: nodes.firstOrNull()

    private fun discover(then: () -> Unit = {}) {
        Wearable.getCapabilityClient(context).getCapability("zlink_phone", CapabilityClient.FILTER_REACHABLE)
            .addOnSuccessListener { cap ->
                val withApp = pick(cap.nodes)
                if (withApp != null) {
                    target = withApp.id
                    LiveState.phoneName.value = withApp.displayName
                    LiveState.phoneHasApp.value = true
                    LiveState.phoneChecked.value = true
                    then()
                } else fallback(then)
            }
            .addOnFailureListener { fallback(then) }
    }

    private fun fallback(then: () -> Unit) {
        Wearable.getNodeClient(context).connectedNodes
            .addOnSuccessListener { list ->
                val n = pick(list)
                target = n?.id
                LiveState.phoneName.value = n?.displayName
                LiveState.phoneHasApp.value = if (n == null) null else false
                LiveState.phoneChecked.value = true
                if (n != null) then()
            }
            .addOnFailureListener { LiveState.phoneName.value = null; LiveState.phoneChecked.value = true }
    }

    private fun send(path: String, body: JSONObject) {
        val id = target
        if (id == null) { discover { send(path, body) }; return }
        messages.sendMessage(id, path, body.toString().toByteArray(Charsets.UTF_8))
            .addOnFailureListener { target = null }
    }

    companion object { const val VERSION = "0.2.0" }
}
