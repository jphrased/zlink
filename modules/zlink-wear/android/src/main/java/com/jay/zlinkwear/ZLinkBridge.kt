package com.jay.zlinkwear

import android.content.Context
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject

/**
 * Process-wide phone-side state shared by the background listener service and the JS module.
 * Protocol (watch ⇄ phone), all JSON bodies:
 *   watch → phone  /zlink/handshake {v}          → phone replies /zlink/handshake_ack natively
 *                  /zlink/set_shift_mode {mode}  (street|spirited|track|auto|stealth)
 *                  /zlink/bookmark_event {t}
 *                  /zlink/driver_biometrics {t,bpm}
 *   phone → watch  /zlink/handshake_ack {app,session,shiftMode,js}
 *                  /zlink/telemetry_frame {...}  ~4 Hz while a session is live
 *                  /zlink/session {active}
 *                  /zlink/cue {kind,timings,amplitudes}
 *                  /zlink/cooldown_prompt {sec}
 *                  DataItem /zlink/shift_state {mode,t}
 *                  /zlink/drive_mode {drive,t,at,re?}  the phone's driving mode (sent from JS)
 *   watch → phone  /zlink/pick_drive_mode {drive,t}  a driving mode picked on the watch
 *                  /zlink/open_watch {t}  something covers ZLink on the watch: open it again (zlinkwatch://drive)
 *   watch → phone  channel /zlink/solo_trip/<id>  (a watch-only trip, JSON lines) → saved to
 *                  files/solo_inbox/<id>.jsonl, imported by JS, acked with /zlink/solo_trip_ack {id}
 *   phone → watch  channel /zlink/update_apk/<build>  (ZLink-Wear.apk from the GitHub release; the watch
 *                  saves it, checks it, and asks on the watch before installing)
 *   watch → phone  /zlink/update_status {state,build,message}  received | installed | failed | needs_permission
 */
object ZLinkBridge {
  private const val PREFS = "zlink_wear"
  const val MODES = "street|spirited|track|auto|stealth"

  @Volatile var session = false
  /** Current topology as the phone sees it (FULL_TRIO, PHONE_WATCH_FUSION, ...), set from JS. */
  @Volatile var topology = ""
  /** Set by the JS module while the React app is alive. */
  @Volatile var sink: ((String, String) -> Unit)? = null
  private val pending = ArrayDeque<Pair<String, String>>()

  fun shiftMode(ctx: Context): String =
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("shiftMode", "auto") ?: "auto"

  fun setShiftMode(ctx: Context, mode: String) {
    if (mode !in MODES.split('|')) return
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("shiftMode", mode).apply()
    val req = PutDataMapRequest.create("/zlink/shift_state").apply {
      dataMap.putString("mode", mode)
      dataMap.putLong("t", System.currentTimeMillis())
    }.asPutDataRequest().setUrgent()
    Wearable.getDataClient(ctx).putDataItem(req)
  }

  /** Deliver to JS now, or keep it (bounded) until the app opens: e.g. a bookmark tapped while backgrounded. */
  @Synchronized fun dispatch(path: String, json: String) {
    val s = sink
    if (s != null) { s(path, json); return }
    if (path == "/zlink/driver_biometrics") return // live-only, no point replaying
    if (pending.size >= 50) pending.removeFirst()
    pending.addLast(path to json)
  }

  @Synchronized fun drain(): List<Pair<String, String>> = pending.toList().also { pending.clear() }

  /** The watch app's versionCode from its last handshake (-1 = unknown: a watch app older than 0.8). */
  fun watchBuild(ctx: Context): Long = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("watchBuild", -1L)
  fun setWatchBuild(ctx: Context, build: Long) {
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("watchBuild", build).apply()
  }

  fun ack(ctx: Context, nodeId: String) {
    val body = JSONObject()
      .put("app", true)
      .put("session", session)
      .put("shiftMode", shiftMode(ctx))
      .put("js", sink != null)
      .put("topology", topology)
      .toString().toByteArray(Charsets.UTF_8)
    Wearable.getMessageClient(ctx).sendMessage(nodeId, "/zlink/handshake_ack", body)
  }
}
