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
            "/zlink/telemetry_frame" -> { onFrame(e.data); if (WatchPrefs.hasPendingBookmarks()) flushPendingBookmarks() }
            "/zlink/launch_result" -> { LiveState.heard(); LiveState.launch.value = LaunchState.fromJson(String(e.data, Charsets.UTF_8)) }
        }
    }

    private val dataListener = DataClient.OnDataChangedListener { events: DataEventBuffer ->
        events.forEach { ev -> if (ev.dataItem.uri.path == "/zlink/shift_state") readShift(ev.dataItem) }
        events.release()
    }

    private var listening = false
    private fun listen(on: Boolean) {
        if (on == listening) return
        listening = on
        if (on) { messages.addListener(listener); LiveState.frameListeners++ } else { messages.removeListener(listener); LiveState.frameListeners = (LiveState.frameListeners - 1).coerceAtLeast(0) }
    }

    fun start() {
        listen(true)
        data.addListener(dataListener)
        // shift mode last set on the phone (DataItem survives disconnects)
        data.getDataItems(Uri.parse("wear://*/zlink/shift_state")).addOnSuccessListener { buf ->
            buf.forEach { readShift(it) }
            buf.release()
        }
        handshake()
    }

    /** Frames only (used by the background session service while the screen is off). */
    fun startFramesOnly() = listen(true)
    fun stopFramesOnly() = listen(false)

    fun stop() {
        listen(false)
        data.removeListener(dataListener)
    }

    /** Find the phone, then ping it. The phone answers natively with /zlink/handshake_ack. */
    fun handshake() = discover { send("/zlink/handshake", JSONObject().put("v", VERSION).put("build", WatchUpdate.ownBuild(context))) }

    fun setShiftMode(mode: String) {
        LiveState.shiftMode.value = mode
        send("/zlink/set_shift_mode", JSONObject().put("mode", mode).put("t", System.currentTimeMillis()))
    }

    /** The mode picked on the watch, until the phone confirms it (sent when picked and with every handshake). */
    fun sendModePick() {
        val p = LiveState.modePick.pending ?: return
        send("/zlink/pick_drive_mode", JSONObject().put("drive", p.mode).put("t", p.t), onSent = { LiveState.modePick.delivered(p, System.currentTimeMillis()) })
    }

    /** Something covers ZLink during a drive and the watch may not open itself: the phone may. */
    fun askToOpen() = send("/zlink/open_watch", JSONObject().put("t", System.currentTimeMillis()))

    /** A buzz strength picked on the watch: the phone's Garage shows the same one. */
    fun sendHapticPreset(preset: String) = send("/zlink/haptic_preset", JSONObject().put("preset", preset))

    /**
     * Bookmark: t is in the phone's clock (BookmarkClock corrects only a real clock difference, not latency) so it
     * lands on the same moment in phone and Studio replay; watchT and skew are kept for checking that.
     */
    /**
     * Returns true when it went to the phone now (link live), false when the link was down and the watch stored it
     * (SAVED ON WATCH · PENDING SYNC). Stored ones go out with `late` when frames come back; a send that fails while
     * the link looked live is stored the same way.
     */
    fun bookmark(): Boolean {
        LiveState.bookmarks.value += 1
        val now = System.currentTimeMillis()
        val c = LiveState.bookmarkClock
        val body = JSONObject().put("t", c.phoneTime(now)).put("watchT", now).put("skew", c.skewMs ?: JSONObject.NULL)
        if (LiveState.link(now) != CockpitRules.Link.LIVE) {
            WatchPrefs.addPendingBookmark(body.toString())
            SessionLog.add("bookmark", "saved on watch, pending sync", now)
            return false
        }
        send("/zlink/bookmark_event", body) { WatchPrefs.addPendingBookmark(body.toString()) }
        return true
    }

    private fun flushPendingBookmarks() {
        val items = WatchPrefs.takePendingBookmarks()
        if (items.isEmpty()) return
        SessionLog.add("bookmark", "${items.size} pending bookmark(s) sent to the phone", System.currentTimeMillis())
        items.forEach { raw -> val b = try { JSONObject(raw) } catch (_: Exception) { return@forEach }; send("/zlink/bookmark_event", b.put("late", true)) { WatchPrefs.addPendingBookmark(raw) } }
        LiveState.bookmarkPending.value = false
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

    /**
     * Right-wrist throw as a candidate shift event. gate = the classifier's gear, only when it is sure (the phone's
     * WristGearCheck records agreement with the OBD gear; it never changes the gear shown). cand/conf/why/pv are
     * for the review: Unknown is sent as no gate with why = far / close / ambiguous / weakGear / noProfile.
     */
    fun wristShift(t: Long, ms: Long, smooth: Int, cand: GearCandidate?, profileVersion: Int?) = send("/zlink/wrist_shift", JSONObject()
        .put("t", LiveState.bookmarkClock.phoneTime(t)).put("ms", ms).put("smooth", smooth)
        .apply {
            cand?.gear?.let { put("gate", it) }
            if (cand != null) { put("conf", cand.confidence); put("why", cand.reason); put("dist", cand.distDeg) }
            profileVersion?.let { put("pv", it) }
        })

    /**
     * Calibrate Shifter result. gates (N, 1–6, R, WHEEL mean poses) is what older phone builds read; version and
     * the full schema-2 profile ride along for the phone's review. null = profile reset.
     */
    fun sendGateProfile(p: ShifterProfile?) {
        val gates = JSONObject()
        p?.gates()?.forEach { (k, q) -> gates.put(k, org.json.JSONArray(q.map { it.toDouble() })) }
        send("/zlink/gate_profile", JSONObject().put("at", System.currentTimeMillis()).put("confidence", p?.confidence ?: JSONObject.NULL).put("gates", gates)
            .put("version", p?.version ?: JSONObject.NULL).put("profile", p?.toJson() ?: JSONObject.NULL))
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

    fun send(path: String, body: JSONObject, onSent: (() -> Unit)? = null, onFail: (() -> Unit)? = null) {
        val id = target
        if (id == null) { discover { send(path, body, onSent, onFail) }; return }
        messages.sendMessage(id, path, body.toString().toByteArray(Charsets.UTF_8))
            .addOnSuccessListener { onSent?.invoke() }
            .addOnFailureListener { target = null; onFail?.invoke() }
    }

    companion object {
        const val VERSION = "0.8.0"
        private var savedSkew: Long? = null
        fun onFrame(data: ByteArray) {
            LiveState.heard()
            TelemetryFrame.parse(String(data, Charsets.UTF_8))?.let {
                if (DemoDrive.running) DemoDrive.stop("phone session started")
                LiveState.bookmarkClock.frame(it.receivedAt, it.t)
                LiveState.bookmarkClock.skewMs?.let { sk -> if (savedSkew == null || kotlin.math.abs(sk - savedSkew!!) > 200) { savedSkew = sk; WatchPrefs.setClockSkew(sk) } }
                LiveState.frame.value = it
                DriveSession.onFrame(it)
                LiveState.onFrameShiftLight(it)
                if (it.mode != LiveState.shiftMode.value) LiveState.shiftMode.value = it.mode
                LiveState.onDriveMode(it.drive)
            }
        }
    }
}
