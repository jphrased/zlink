package com.jay.zlink.wear

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import org.json.JSONObject
import java.io.File

/**
 * The watch's background session, kept alive with the screen off. Two modes:
 *
 *  - SOLO: watch alone. Own GPS (1 Hz) + heart rate written to SoloTripStore, 0–60 timing with
 *    the 60 mph buzz, launch timer, right-wrist kinematics, and (if enabled) direct BLE OBD-II
 *    with local shift cues. Recording starts once moving (> 15 km/h), stops after 3 min parked
 *    or when the phone link comes back (the trip then syncs to the phone).
 *  - LINKED: phone session running. Heart rate (sent every 3 s) + right-wrist kinematics
 *    (/zlink/wrist_shift, /zlink/habit), and the phone's frames for road speed. Ends when the
 *    phone ends the session or frames go stale for 2 minutes.
 *
 * v1.0 (first in-car test: "the watch app closes when I lower my wrist"): the foreground notification is now a
 * Wear OS Ongoing Activity. Without one, Wear OS goes back to the watch face after the screen-off timeout;
 * with one, the app stays the current app, a tap on the watch-face icon or Recents returns to the same drive,
 * and the activity can sit in ambient instead of being closed. Every start/stop and its reason goes to
 * SessionLog (and on to the phone's drive black box).
 */
class WearBackgroundSessionService : Service(), LocationListener, SensorEventListener {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var link: PhoneLink
    private var wrist: RightWristKinematicsEngine? = null
    private var gpsOn = false
    private var motionOn = false
    private var lastBusyAt = 0L
    private var startedAt = 0L

    private var file: File? = null
    private var hr: Int? = null
    private var lastHrSent = 0L
    private var stillSince: Long? = null
    private var distKm = 0.0
    private var prev: Location? = null
    private var gpsKph = 0.0
    // 0–60 from a standstill
    private var launchFrom: Long? = null
    private var stoppedAt: Long? = null
    // solo launch timer
    private var goAt: Long? = null
    private var reactionMs: Int? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        WatchPrefs.init(this)
        link = PhoneLink(this)
        startedAt = System.currentTimeMillis()
        if (has(Manifest.permission.BODY_SENSORS)) {
            val sm = getSystemService(Context.SENSOR_SERVICE) as SensorManager
            sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
        }
        LiveState.wrist.value = WristStats()
        wrist = RightWristKinematicsEngine(this, ::onThrow, ::onRest).also {
            it.speedKmh = { speedNow() }
            it.carAccel = { carAccelNow() }
        }
        main.postDelayed(tick, 5000)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) SessionLog.add("service", "restarted by the system (sticky) after the process was killed")
        when (intent?.action) {
            ACTION_STOP -> { SessionLog.add("service", "stop requested (${stopReason ?: "manual"})"); endTrip(); stopSelf(); return START_NOT_STICKY }
            ACTION_BOOKMARK -> file?.let {
                SoloTripStore.append(it, JSONObject().put("t", System.currentTimeMillis()).put("bm", 1))
                LiveState.solo.value = LiveState.solo.value.copy(bookmarks = LiveState.solo.value.bookmarks + 1)
            }
            ACTION_LAUNCH -> armSoloLaunch()
            ACTION_LINKED -> enterLinked()
            ACTION_DEMO -> enterDemo()
            else -> if (mode == MODE_DEMO) enterDemo() else enterSolo() // ACTION_SOLO or a sticky restart
        }
        return START_STICKY
    }

    private fun enterSolo() {
        if (!startInForeground(solo = true)) return
        mode = MODE_SOLO
        link.stopFramesOnly()
        lastBusyAt = System.currentTimeMillis()
        motion()
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        if (!gpsOn && has(Manifest.permission.ACCESS_FINE_LOCATION)) requestGps(lm)
    }

    private fun enterLinked() {
        flushDwell(System.currentTimeMillis())
        endTrip()
        if (gpsOn) { (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this); gpsOn = false }
        LiveState.solo.value = SoloStats()
        if (!startInForeground(solo = false)) return
        mode = MODE_LINKED
        startedAt = System.currentTimeMillis()
        link.startFramesOnly()
        motion()
    }

    /** Motion sensors on or off (PowerRules.motionNeeded); checked again every tick, e.g. after a calibration or when the adapter drops. */
    private fun motion() {
        val w = wrist ?: return
        val on = mode != MODE_DEMO && PowerRules.motionNeeded(mode == MODE_LINKED, LiveState.frame.value?.rpm != null, GateCalibration.gates().isNotEmpty())
        if (on == motionOn) return
        motionOn = on
        if (on) w.start() else w.stop()
        SessionLog.add("power", if (on) "motion sensors on" else "motion sensors resting (shifter not calibrated)")
    }

    /** Demo Drive: just the Ongoing Activity (no GPS, no frames from the phone), so the demo survives wrist-down. */
    private fun enterDemo() {
        if (!startInForeground(solo = false, demo = true)) return
        mode = MODE_DEMO
        startedAt = System.currentTimeMillis()
    }

    override fun onDestroy() {
        SessionLog.add("service", "ended (${mode ?: "?"} mode, battery ${batteryPct() ?: "?"} %)")
        DriveSession.check(System.currentTimeMillis())
        wrist?.takeRejected()?.let { SessionLog.add("wrist", it) }
        link.sendLog(SessionLog.takeUnsent())
        main.removeCallbacksAndMessages(null)
        flushDwell(System.currentTimeMillis())
        endTrip()
        wrist?.stop()
        link.stopFramesOnly()
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this)
        (getSystemService(Context.SENSOR_SERVICE) as SensorManager).unregisterListener(this)
        mode = null
        LiveState.solo.value = SoloStats()
        super.onDestroy()
    }

    /** Linked mode housekeeping: stop when the phone session is over. */
    private val tick: Runnable = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            if (mode == MODE_LINKED) {
                val lastFrame = LiveState.frame.value?.receivedAt ?: startedAt
                if (LiveState.sessionEndedAt.value > startedAt) { SessionLog.add("service", "drive over: phone ended the session"); stopSelf(); return }
                if (now - lastFrame > 120_000) { SessionLog.add("service", "drive over: no phone frames for 2 min"); stopSelf(); return }
            }
            if (mode == MODE_DEMO && !DemoDrive.running) { stopSelf(); return }
            if (mode == MODE_SOLO) {
                if (LiveState.onScreen.value || file != null) lastBusyAt = now
                if (PowerRules.soloIdle(LiveState.onScreen.value, file != null, now, lastBusyAt)) { SessionLog.add("service", "watch-only mode ended: closed and not moving for 10 min"); stopSelf(); return }
            }
            motion()
            DriveSession.check(now)
            if (mode == MODE_LINKED) logVitals(now)
            // session log to the phone every 30 s while linked (lands in the drive black box)
            if (mode == MODE_LINKED && now - lastLogSent >= 30_000) { lastLogSent = now; link.sendLog(SessionLog.takeUnsent()) }
            if (now - lastDwellAt >= 30_000) { lastDwellAt = now; flushDwell(now) }
            // solo launch timeout: no 60 mph within 20 s of GO
            goAt?.let { g -> if (now - g > 20_000) { goAt = null; LiveState.launch.value = LiveState.launch.value.copy(phase = "result", reactionMs = reactionMs, at = now) } }
            main.postDelayed(this, 5000)
        }
    }

    private fun batteryPct() = getSystemService(BatteryManager::class.java)?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)?.takeIf { it in 0..100 }

    private val vitals = WatchVitals()
    /** Battery, power saving, freezes and missing phone numbers, for the drive's black box. */
    private fun logVitals(now: Long) {
        val pct = batteryPct()
        val saver = getSystemService(PowerManager::class.java)?.isPowerSaveMode == true
        vitals.tick(SystemClock.elapsedRealtime(), pct, saver, LiveState.onScreen.value, LiveState.frame.value?.let { now - it.receivedAt })
            .forEach { SessionLog.add("power", it, now) }
    }

    private fun speedNow(): Double = when (mode) {
        MODE_LINKED -> LiveState.frame.value?.kph ?: 0.0
        else -> gpsKph
    }

    /** Frames come ~4 times a second; one older than 1.5 s says nothing about now. */
    private fun carAccelNow(): Double {
        val f = LiveState.frame.value ?: return 0.0
        if (mode != MODE_LINKED || f.sim || System.currentTimeMillis() - f.receivedAt > 1500) return 0.0
        return (f.carG ?: 0.0) * 9.81
    }

    // ---- right-wrist kinematics ----
    private fun onThrow(t: Long, ms: Long, smooth: Int) {
        if (speedNow() < 3 && mode == MODE_SOLO) return // parked: hand movement, not a shift
        LiveState.recordThrow(t, ms, smooth)
        // candidate shift event only: never changes the gear shown or a shift cue
        val profile = GateCalibration.profile()
        val cand = wrist?.let { w -> if (profile != null) ShifterClassifier.classify(profile, w.quat) else GateCalibration.gates().takeIf { it.isNotEmpty() }?.let { g -> WristKinematicsCore.nearestGate(g, w.quat).let { GearCandidate(it, 0.0, 0.0, 0, if (it == null) "close" else "legacy") } } }
        val f = LiveState.frame.value
        DriveSession.wristThrow(t, cand?.gear, f != null && !f.sim && f.rpm != null && LiveState.link(t) == CockpitRules.Link.LIVE)
        if (mode == MODE_LINKED) link.wristShift(t, ms, smooth, cand, profile?.version)
        else file?.let { SoloTripStore.append(it, JSONObject().put("t", t).put("ws", ms).put("sm", smooth)) }
    }

    private var lastDwellAt = 0L
    /** Shifter vs wheel time: totals on the watch, deltas to the phone (linked) or the solo trip file. */
    private fun flushDwell(t: Long) {
        val d = wrist?.takeDwell() ?: return
        if (d.sum() == 0L) return
        LiveState.wrist.value = LiveState.wrist.value.let { it.copy(shifterMs = it.shifterMs + d[0], wheelMs = it.wheelMs + d[1], otherMs = it.otherMs + d[2]) }
        if (mode == MODE_LINKED) link.dwell(t, d)
        else file?.let { SoloTripStore.append(it, JSONObject().put("t", t).put("dw", org.json.JSONArray(d.toList()))) }
    }

    /** Hand resting on the shifter: logged for the trip, no buzz (it would repeat every 30 s once calibrated). */
    private fun onRest(t: Long) {
        LiveState.wrist.value = LiveState.wrist.value.let { it.copy(rests = it.rests + 1) }
        if (mode == MODE_LINKED) link.habit("shifterRest", t)
        else file?.let { SoloTripStore.append(it, JSONObject().put("t", t).put("rest", 1)) }
    }

    // ---- solo launch timer: 3-stage countdown, GO, then 0–60 ----
    private fun armSoloLaunch() {
        if (speedNow() > 2) { LiveState.launch.value = LaunchState(phase = "error", error = "Stop the car first", at = System.currentTimeMillis()); return }
        val now = System.currentTimeMillis()
        HapticEngine.play(this, "launch1")
        main.postDelayed({ HapticEngine.play(this, "launch2") }, 1000)
        main.postDelayed({ HapticEngine.play(this, "launchGo") }, 2000)
        goAt = now + 2000
        reactionMs = null
        LiveState.launch.value = LaunchState(phase = "armed", goAt = now + 2000)
    }

    /** Speed from GPS (1 Hz): 0–60 and launch reaction. */
    private fun speedEvent(now: Long, kph: Double) {
        if (kph < 2) { stoppedAt = now; launchFrom = null }
        else if (stoppedAt != null && launchFrom == null) {
            launchFrom = stoppedAt
            goAt?.let { g -> if (reactionMs == null && now > g) reactionMs = (now - g).toInt() }
        }
        val lf = launchFrom
        if (lf != null && kph >= 96.56) {
            val g = goAt
            val from = if (g != null && lf < g) g else lf
            val sec = (now - from) / 1000.0
            launchFrom = null; stoppedAt = null
            if (sec in 2.5..20.0) {
                HapticEngine.play(this, "hit60")
                file?.let { val o = JSONObject().put("t", now).put("run", "0-60").put("sec", sec); reactionMs?.let { r -> o.put("rx", r) }; SoloTripStore.append(it, o) }
                val s = LiveState.solo.value
                LiveState.solo.value = s.copy(last060 = sec, best060 = minOf(sec, s.best060 ?: sec))
                if (g != null) { LiveState.launch.value = LaunchState(phase = "result", reactionMs = reactionMs, t060 = sec, at = now); goAt = null }
            }
        }
    }

    override fun onLocationChanged(loc: Location) {
        val now = System.currentTimeMillis()
        val kph = if (loc.hasSpeed()) loc.speed * 3.6 else 0.0
        gpsKph = kph
        // auto start / stop
        if (file == null && kph > 15) { file = SoloTripStore.begin(this, now); distKm = 0.0; LiveState.solo.value = LiveState.solo.value.copy(recording = true, startedAt = now, bookmarks = 0) }
        if (kph < 3) stillSince = stillSince ?: now else stillSince = null
        if (file != null && stillSince != null && now - stillSince!! > 180_000) endTrip()
        speedEvent(now, kph)
        prev?.let { if (file != null) distKm += it.distanceTo(loc) / 1000.0 }
        prev = loc
        file?.let {
            val o = JSONObject().put("t", now).put("lat", loc.latitude).put("lon", loc.longitude).put("kph", kph)
            if (loc.hasAltitude()) o.put("alt", loc.altitude)
            if (loc.hasBearing()) o.put("brg", loc.bearing.toDouble())
            hr?.let { h -> o.put("hr", h) }
            SoloTripStore.append(it, o)
        }
        LiveState.solo.value = LiveState.solo.value.copy(kph = kph, gpsFix = true, distKm = distKm, recording = file != null)
    }

    override fun onSensorChanged(e: SensorEvent) {
        val b = e.values.firstOrNull()?.toInt() ?: return
        if (b !in 31..229) return
        hr = b
        LiveState.heartRate.value = b
        val now = System.currentTimeMillis()
        LiveState.sessionHrAt = now
        // the phone counts a heart rate as live for 5 s
        if (mode == MODE_LINKED && now - lastHrSent >= 3000) { lastHrSent = now; link.sendHeartRate(b) }
    }

    override fun onAccuracyChanged(s: Sensor?, a: Int) = Unit
    @Deprecated("Deprecated in Java") override fun onStatusChanged(p: String?, s: Int, b: android.os.Bundle?) = Unit
    override fun onProviderEnabled(p: String) = Unit
    override fun onProviderDisabled(p: String) = Unit

    private fun endTrip() {
        val f = file ?: return
        file = null
        SoloTripStore.finish(f, System.currentTimeMillis())
        LiveState.solo.value = LiveState.solo.value.copy(recording = false)
        SoloSync.trySync(this)
    }

    @SuppressLint("MissingPermission")
    private fun requestGps(lm: LocationManager) {
        try { lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, Looper.getMainLooper()); gpsOn = true } catch (_: Exception) {}
    }

    private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    private var lastLogSent = 0L

    /** Foreground notification + Wear OS Ongoing Activity (keeps ZLink the current app instead of the watch face). */
    private fun startInForeground(solo: Boolean, demo: Boolean = false): Boolean {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "ZLink drive session", NotificationManager.IMPORTANCE_LOW))
        // SINGLE_TOP: returns to the running cockpit (same drive) instead of starting a new screen
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle(if (demo) "ZLink demo drive" else if (solo) "ZLink solo mode" else "ZLink drive")
            .setContentText(if (demo) "Ready, Shift Now, Post-Shift and Link Lost on the watch" else if (solo) "Recording GPS, heart rate and shifts on the watch" else "Shift cues, heart rate and shift kinematics")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(open)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
        try {
            val status = Status.Builder().addTemplate("#type# #time#").addPart("type", Status.TextPart(if (demo) "Demo" else if (solo) "Solo" else "Drive"))
                .addPart("time", Status.StopwatchPart(SystemClock.elapsedRealtime())).build()
            OngoingActivity.Builder(applicationContext, NOTIF_ID, b)
                .setStaticIcon(R.drawable.ic_launcher)
                .setTouchIntent(open)
                .setStatus(status)
                .build()
                .apply(applicationContext)
        } catch (e: Exception) { SessionLog.add("service", "ongoing activity failed: ${e.message}") }
        val n: Notification = b.build()
        if (Build.VERSION.SDK_INT >= 34) {
            var type = 0
            if (solo && has(Manifest.permission.ACCESS_FINE_LOCATION)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            if (has(Manifest.permission.BODY_SENSORS)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
            // linked drive without heart-rate permission: the phone link is the connected device (CHANGE_NETWORK_STATE
            // is a normal permission that satisfies the connectedDevice type), so the session no longer quits here
            if (type == 0 && !solo) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            if (type == 0) { SessionLog.add("service", "not started: no permission allows a background session (location / body sensors)"); stopSelf(); return false }
            try { startForeground(NOTIF_ID, n, type) } catch (e: Exception) { SessionLog.add("service", "startForeground refused: ${e.message}"); stopSelf(); return false }
        } else {
            startForeground(NOTIF_ID, n)
        }
        SessionLog.add("service", "running in the foreground (${if (demo) "demo" else if (solo) "solo" else "linked"}, ongoing activity)")
        return true
    }

    companion object {
        private const val CHANNEL = "solo"
        private const val NOTIF_ID = 42
        const val ACTION_STOP = "stop"
        const val ACTION_BOOKMARK = "bookmark"
        const val ACTION_SOLO = "solo"
        const val ACTION_LINKED = "linked"
        const val ACTION_LAUNCH = "launch"
        const val ACTION_DEMO = "demo"
        const val MODE_DEMO = "demo"
        const val MODE_SOLO = "solo"
        const val MODE_LINKED = "linked"
        @Volatile var mode: String? = null
        @Volatile var stopReason: String? = null
        val running get() = mode != null
        val solo get() = mode == MODE_SOLO
        val linked get() = mode == MODE_LINKED
        val demo get() = mode == MODE_DEMO

        private fun intent(c: Context, a: String) = Intent(c, WearBackgroundSessionService::class.java).setAction(a)
        fun start(c: Context) { mode = MODE_SOLO; ContextCompat.startForegroundService(c, intent(c, ACTION_SOLO)) }
        fun startLinked(c: Context) { mode = MODE_LINKED; ContextCompat.startForegroundService(c, intent(c, ACTION_LINKED)) }
        fun startDemo(c: Context) { if (mode != null && mode != MODE_DEMO) return; mode = MODE_DEMO; ContextCompat.startForegroundService(c, intent(c, ACTION_DEMO)) }
        fun stopDemo(c: Context) { if (mode == MODE_DEMO) stop(c, "demo over") }
        fun stop(c: Context, reason: String = "manual") { if (running) { stopReason = reason; c.startService(intent(c, ACTION_STOP)) } }
        fun bookmark(c: Context) { if (solo) c.startService(intent(c, ACTION_BOOKMARK)) }
        fun launch(c: Context) { if (solo) c.startService(intent(c, ACTION_LAUNCH)) }
    }
}
