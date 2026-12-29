package com.jay.zlinkwear

import android.content.Context
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.Wearable
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Phone side of the watch link. Wraps Google's Wearable Data Layer:
 *  - isPaired(): is a watch running Wear OS connected right now
 *  - sendMessage(path, json): fire-and-forget message to every connected watch
 *  - "message" event: { path, json } for anything the ZLink watch app sends (see ZLinkBridge for the protocol)
 * The watch app must use the same applicationId (com.jay.zlink) and signing key, or Google
 * Play services won't deliver messages between them.
 */
class ZLinkWearModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private var sensors: DriveSensors? = null
  private fun driveSensors() = sensors ?: DriveSensors(context).also { sensors = it }

  @Volatile private var nodeIds: List<String> = emptyList() // cached so live data (4 Hz) doesn't re-query nodes

  override fun definition() = ModuleDefinition {
    Name("ZLinkWear")
    Events("message", "motion", "location")

    // Everything from the watch arrives through ZLinkPhoneWearableService (background-safe);
    // while the React app is alive it is forwarded here as "message" events.
    OnCreate { ZLinkBridge.sink = { path, json -> sendEvent("message", mapOf("path" to path, "json" to json)) } }
    OnActivityEntersForeground { CarLink.onScreen = true }
    OnActivityEntersBackground { CarLink.onScreen = false }
    OnDestroy { CarLink.onScreen = false; ZLinkBridge.sink = null; sensors?.stop(); sensors = null }

    // ---- drive GPS + G-sensor: keep running while another app is in front (see DriveSensors.kt) ----
    Function("startMotion") {
      driveSensors().startMotion { v -> sendEvent("motion", mapOf("v" to v.toList())) }
    }
    Function("stopMotion") { sensors?.stopMotion() }
    Function("startLocation") { intervalMs: Double ->
      driveSensors().startLocation(intervalMs.toLong()) { l, alt ->
        sendEvent("location", mapOf(
          "lat" to l.latitude, "lon" to l.longitude,
          "alt" to alt.metres, "msl" to alt.seaLevel,
          "speed" to if (l.hasSpeed()) l.speed.toDouble() else null, // m/s
          "heading" to if (l.hasBearing()) l.bearing.toDouble() else null,
          "acc" to if (l.hasAccuracy()) l.accuracy.toDouble() else null, // m
          "altAcc" to if (l.hasVerticalAccuracy()) l.verticalAccuracyMeters.toDouble() else null, // m
          "t" to l.time.toDouble(),
        ))
      }
    }
    Function("stopLocation") { sensors?.stopLocation() }

    Function("setSession") { active: Boolean ->
      ZLinkBridge.session = active
      if (active) ZLinkTripService.start(context, "Recording drive") else ZLinkTripService.stop(context)
    }

    // ---- cabin sound level (memory-only RMS) ----
    Function("startSoundMeter") { SoundMeter.start() }
    Function("stopSoundMeter") { SoundMeter.stop() }
    Function("getSoundLevel") { SoundMeter.level }

    // ---- car head-unit Bluetooth (zero-touch trips) ----
    Function("listBondedDevices") {
      try {
        val bm = context.getSystemService(android.bluetooth.BluetoothManager::class.java)
        bm?.adapter?.bondedDevices?.map { mapOf("name" to (it.name ?: it.address), "address" to it.address) } ?: emptyList()
      } catch (_: SecurityException) { emptyList<Map<String, String>>() }
    }
    Function("setCar") { name: String?, address: String? -> CarLink.setCar(context, name, address) }
    Function("getCar") { mapOf("name" to CarLink.carName(context), "address" to CarLink.carAddress(context)) }
    Function("headUnit") { CarLink.headUnit(context) }
    Function("carState") { mapOf("connectedAt" to CarLink.connectedAt.toDouble(), "disconnectedAt" to CarLink.disconnectedAt.toDouble()) }
    Function("canDrawOverlays") { android.provider.Settings.canDrawOverlays(context) }
    Function("openOverlaySettings") {
      val i = android.content.Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:" + context.packageName))
        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(i)
    }
    /** "running (location+connectedDevice)", "starting", "refused by Android: …", "stopped", "never started". */
    Function("tripServiceState") { ZLinkTripService.state }
    /** true while the screen is on (interactive). */
    Function("screenOn") { context.getSystemService(android.os.PowerManager::class.java)?.isInteractive ?: true }
    // ---- Android system readiness (Garage → Reliability) ----
    /** true = battery "Unrestricted" (exempt from Doze / App Standby for ZLink). */
    Function("ignoresBatteryOptimizations") {
      context.getSystemService(android.os.PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: false
    }
    /** true = the user set ZLink's battery use to "Restricted" (background work is blocked). */
    Function("isBackgroundRestricted") {
      if (android.os.Build.VERSION.SDK_INT >= 28) context.getSystemService(android.app.ActivityManager::class.java)?.isBackgroundRestricted ?: false else false
    }
    /** Android's own "Let app always run in background?" dialog; falls back to the app's settings page. */
    Function("requestUnrestrictedBattery") {
      val pkg = android.net.Uri.parse("package:" + context.packageName)
      try {
        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }
    /** App info page (Samsung: Battery → Unrestricted lives here). */
    Function("openAppSettings") {
      context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + context.packageName)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    /** One local notification (parked battery caution etc.). Needs POST_NOTIFICATIONS on Android 13+. */
    Function("notify") { id: Int, title: String, text: String ->
      val nm = context.getSystemService(android.app.NotificationManager::class.java) ?: return@Function false
      nm.createNotificationChannel(android.app.NotificationChannel("caution", "Car cautions", android.app.NotificationManager.IMPORTANCE_HIGH))
      val n = android.app.Notification.Builder(context, "caution")
        .setSmallIcon(android.R.drawable.stat_sys_warning).setContentTitle(title).setContentText(text)
        .setStyle(android.app.Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build()
      try { nm.notify(id, n); true } catch (_: SecurityException) { false }
    }
    /** "car" if ZLink was opened by the car-Bluetooth trigger (consumed once). */
    Function("consumeAutoStart") {
      val act = appContext.currentActivity
      val v = act?.intent?.getStringExtra("zlinkAutoStart")
      act?.intent?.removeExtra("zlinkAutoStart")
      v
    }
    Function("setTopology") { t: String -> ZLinkBridge.topology = t }
    /** Solo trips received from the watch and not yet imported: ids, oldest first. */
    Function("listSoloTrips") {
      (java.io.File(context.filesDir, "solo_inbox").listFiles { f -> f.extension == "jsonl" } ?: emptyArray()).map { it.nameWithoutExtension }.sorted()
    }
    Function("readSoloTrip") { id: String -> java.io.File(java.io.File(context.filesDir, "solo_inbox"), "$id.jsonl").takeIf { it.exists() }?.readText() }
    Function("deleteSoloTrip") { id: String -> java.io.File(java.io.File(context.filesDir, "solo_inbox"), "$id.jsonl").delete() }
    Function("getShiftMode") { ZLinkBridge.shiftMode(context) }
    Function("setShiftMode") { mode: String -> ZLinkBridge.setShiftMode(context, mode) }
    /** Messages that arrived while the app was closed (e.g. bookmarks), oldest first. */
    Function("drainPending") { ZLinkBridge.drain().map { mapOf("path" to it.first, "json" to it.second) } }

    // ---- in-app updates: push ZLink-Wear.apk to the watch (it asks on the watch before installing) ----
    Function("watchBuild") { ZLinkBridge.watchBuild(context).toDouble() }
    /** Streams the APK to the watch (see watchNodes). Resolves with how many watches got it. */
    AsyncFunction("sendWatchUpdate") { path: String, build: Double, promise: Promise ->
      val f = java.io.File(path)
      if (!f.exists()) { promise.reject("E_NO_FILE", "watch update file missing", null); return@AsyncFunction }
      val total = f.length()
      watchNodes({ promise.reject("E_WEAR", it.message ?: "Google Play services didn't answer", it) }) { nodes ->
        if (nodes.isEmpty()) { promise.reject("E_NO_WATCH", "the phone isn't connected to a watch right now", null); return@watchNodes }
        val channels = Wearable.getChannelClient(context)
        var left = nodes.size; var ok = 0; var why: Pair<String, String>? = null; val lock = Any()
        fun done(error: Pair<String, String>?) { synchronized(lock) {
          if (error == null) ok++ else why = error
          if (--left == 0) { if (ok > 0) promise.resolve(ok) else promise.reject(why!!.first, why!!.second, null) }
        } }
        nodes.forEach { n ->
          channels.openChannel(n.id, "/zlink/update_apk/${build.toLong()}")
            .continueWithTask { t -> channels.getOutputStream(t.result) }
            .addOnSuccessListener { out ->
              Thread {
                var sent = 0L
                try {
                  out.use { o -> f.inputStream().use { i ->
                    val buf = ByteArray(32 * 1024)
                    while (true) { val r = i.read(buf); if (r < 0) break; o.write(buf, 0, r); sent += r }
                  } }
                  done(null)
                } catch (e: Exception) { done("E_SEND" to "the watch stopped taking the file after ${sent / 1024} of ${total / 1024} KB") }
              }.start()
            }
            .addOnFailureListener { e -> done("E_OPEN" to "${n.displayName} is connected but didn't accept the transfer (${e.message ?: e.javaClass.simpleName})") }
        }
      }
    }

    /** Diagnostics: watches linked over Bluetooth, and which of them Google's Data Layer says have the ZLink watch app. */
    AsyncFunction("status") { promise: Promise ->
      Wearable.getNodeClient(context).connectedNodes
        .addOnSuccessListener { nodes ->
          Wearable.getCapabilityClient(context).getCapability("zlink_wear", CapabilityClient.FILTER_REACHABLE)
            .addOnSuccessListener { cap ->
              promise.resolve(mapOf(
                "linked" to nodes.map { it.displayName },
                "withApp" to cap.nodes.map { it.displayName },
                "listening" to (ZLinkBridge.sink != null),
              ))
            }
            .addOnFailureListener { promise.resolve(mapOf("linked" to nodes.map { it.displayName }, "withApp" to emptyList<String>(), "listening" to (ZLinkBridge.sink != null), "error" to (it.message ?: "capability check failed"))) }
        }
        .addOnFailureListener { promise.resolve(mapOf("linked" to emptyList<String>(), "withApp" to emptyList<String>(), "listening" to (ZLinkBridge.sink != null), "error" to (it.message ?: "Wearable API unavailable"))) }
    }

    /** Opens a zlinkwatch:// screen in the watch app. Best effort: the watch also gets a message / notification. */
    Function("openOnWatch") { uri: String ->
      try {
        val i = android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(uri)).addCategory(android.content.Intent.CATEGORY_BROWSABLE)
        val helper = androidx.wear.remote.interactions.RemoteActivityHelper(context, java.util.concurrent.Executors.newSingleThreadExecutor())
        watchNodes({}) { nodes -> nodes.forEach { n -> try { helper.startRemoteActivity(i, n.id) } catch (_: Exception) {} } }
      } catch (_: Exception) {}
      null
    }

    AsyncFunction("isPaired") { promise: Promise ->
      Wearable.getNodeClient(context).connectedNodes
        .addOnSuccessListener { nodes -> nodeIds = nodes.map { it.id }; promise.resolve(nodes.isNotEmpty()) }
        .addOnFailureListener { promise.resolve(false) } // no Play services / no watch: just "not paired"
    }

    AsyncFunction("sendMessage") { path: String, json: String, promise: Promise ->
      val bytes = json.toByteArray(Charsets.UTF_8)
      val mc = Wearable.getMessageClient(context)
      val cached = nodeIds
      if (cached.isNotEmpty()) {
        cached.forEach { id -> mc.sendMessage(id, path, bytes).addOnFailureListener { e -> nodeIds = emptyList(); reportSendFailure(path, e) } }
        promise.resolve(null)
      } else Wearable.getNodeClient(context).connectedNodes
        .addOnSuccessListener { nodes ->
          nodeIds = nodes.map { it.id }
          if (nodes.isEmpty()) promise.reject("E_NO_WATCH", "No watch connected", null)
          else { nodes.forEach { mc.sendMessage(it.id, path, bytes) }; promise.resolve(null) }
        }
        .addOnFailureListener { promise.reject("E_WEAR", it.message ?: "Wearable API unavailable", it) }
    }
  }

  /**
   * Watches that say they run ZLink; if none says so, every connected watch. Watch builds up to 320 were published
   * without that label (resource shrinking dropped it), so an empty answer doesn't mean the app is missing.
   */
  private fun watchNodes(onError: (Exception) -> Unit, then: (List<Node>) -> Unit) {
    val connected = { Wearable.getNodeClient(context).connectedNodes.addOnSuccessListener { then(it) }.addOnFailureListener { onError(it) }; Unit }
    Wearable.getCapabilityClient(context).getCapability("zlink_wear", CapabilityClient.FILTER_REACHABLE)
      .addOnSuccessListener { cap -> if (cap.nodes.isEmpty()) connected() else then(cap.nodes.toList()) }
      .addOnFailureListener { connected() }
  }

  /** Drive black box: a Data Layer send that failed after the promise resolved (JS only hears about it here). Live only, never queued. */
  private fun reportSendFailure(path: String, e: Exception) {
    if (path == "/zlink/telemetry_frame" && System.currentTimeMillis() - lastFailReport < 10_000) return
    lastFailReport = System.currentTimeMillis()
    val body = org.json.JSONObject().put("error", "$path: ${e.message ?: e.javaClass.simpleName}").put("stack", e.stackTraceToString().take(1500)).toString()
    if (ZLinkBridge.sink != null) ZLinkBridge.dispatch("/zlink/_diag", body)
  }
  private var lastFailReport = 0L
}
