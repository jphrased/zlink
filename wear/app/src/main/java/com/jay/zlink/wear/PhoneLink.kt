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
        when (e.path) {
            "/zlink/telemetry_frame" -> onFrame(e.data)
            "/zlink/launch_result" -> { LiveState.heard(); LiveState.launch.value = LaunchState.fromJson(String(e.data, Charsets.UTF_8)) }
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

    /** Frames only (used by the background session service while the screen is off). */
    fun startFramesOnly() { messages.addListener(listener) }
    fun stopFramesOnly() { messages.removeListener(listener) }

    fun stop() {
        messages.removeListener(listener)
        data.removeListener(dataListener)
    }

    /** Find the phone, then ping it. The phone answers natively with /zlink/handshake_ack. */
    fun handshake() = discover { send("/zlink/handshake", JSONObject().put("v", VERSION).put("build", WatchUpdate.ownBuild(context))) }

    fun setShiftMode(mode: String) {
        LiveState.shiftMode.value = mode
        send("/zlink/set_shift_mode", JSONObject().put("mode", mode).put("t", System.currentTimeMillis()))
    }

    fun bookmark() {
        LiveState.bookmarks.value += 1
        send("/zlink/bookmark_event", JSONObject().put("t", System.currentTimeMillis()))
    }

    /** Drive black box: "something felt off". The phone stamps rpm / gear / boost and keeps the raw adapter log around it. */
    fun markIssue() {
        send("/zlink/mark_issue", JSONObject().put("t", System.currentTimeMillis()))
    }

    fun sendHeartRate(bpm: Int) {
        send("/zlink/driver_biometrics", JSONObject().put("t", System.currentTimeMillis()).put("bpm", bpm))
    }

    /** Track mode, stopped: the phone runs the 3-stage countdown and measures the launch. */
    fun armLaunch() {
        LiveState.launch.value = LaunchState(phase = "armed", goAt = System.currentTimeMillis() + 2000)
        send("/zlink/launch_arm", JSONObject().put("t", System.currentTimeMillis()))
    }

    fun wristShift(t: Long, ms: Long, smooth: Int, gate: String? = null) = send("/zlink/wrist_shift", JSONObject().put("t", t).put("ms", ms).put("smooth", smooth).apply { if (gate != null) put("gate", gate) })

    /** Calibrate Shifter result (N, 1–6, R, WHEEL quaternions) so the phone can cross-check gears. Empty = cleared. */
    fun sendGateProfile(g: Map<String, FloatArray>, confidence: Int?) {
        val gates = JSONObject()
        g.forEach { (k, q) -> gates.put(k, org.json.JSONArray(q.map { it.toDouble() })) }
        send("/zlink/gate_profile", JSONObject().put("at", System.currentTimeMillis()).put("confidence", confidence ?: JSONObject.NULL).put("gates", gates))
    }

    /** Watch session log lines for the phone's drive black box. */
    fun sendLog(lines: List<LogLine>) {
        if (lines.isEmpty()) return
        val arr = org.json.JSONArray()
        lines.forEach { arr.put(JSONObject().put("t", it.t).put("kind", it.kind).put("text", it.text)) }
        send("/zlink/watch_log", JSONObject().put("lines", arr))
    }
    fun habit(kind: String, t: Long) = send("/zlink/habit", JSONObject().put("kind", kind).put("t", t))
    /** v0.8: shifter / wheel / other hand time since the last send (ms), on the habit path. */
    fun dwell(t: Long, d: LongArray) = send("/zlink/habit", JSONObject().put("kind", "dwell").put("t", t).put("shifter", d[0]).put("wheel", d[1]).put("other", d[2]))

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

    fun send(path: String, body: JSONObject) {
        val id = target
        if (id == null) { discover { send(path, body) }; return }
        messages.sendMessage(id, path, body.toString().toByteArray(Charsets.UTF_8))
            .addOnFailureListener { target = null }
    }

    companion object {
        const val VERSION = "0.8.0"
        fun onFrame(data: ByteArray) {
            LiveState.heard()
            TelemetryFrame.parse(String(data, Charsets.UTF_8))?.let {
                LiveState.frame.value = it
                LiveState.onFrameShiftLight(it)
                if (it.mode != LiveState.shiftMode.value) LiveState.shiftMode.value = it.mode
            }
        }
    }
}
