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
import android.os.Build
import android.os.IBinder
import android.os.Looper
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File

/**
 * Foreground service for watch-only (solo) trips: the watch's own GPS (1 Hz) and heart-rate
 * sensor, written to SoloTripStore, with 0–60 mph timing and the 60 mph buzz. Keeps running with
 * the screen off. Recording starts on its own once you're moving (> 15 km/h) and stops after
 * 3 minutes parked, or when the phone link comes back (the trip then syncs to the phone).
 */
class WearBackgroundSessionService : Service(), LocationListener, SensorEventListener {
    private var file: File? = null
    private var lastFixAt = 0L
    private var hr: Int? = null
    private var stillSince: Long? = null
    private var distKm = 0.0
    private var prev: Location? = null
    // 0–60 from a standstill
    private var launchFrom: Long? = null
    private var stoppedAt: Long? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        WatchPrefs.init(this)
        startInForeground()
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        if (has(Manifest.permission.ACCESS_FINE_LOCATION)) requestGps(lm)
        if (has(Manifest.permission.BODY_SENSORS)) {
            val sm = getSystemService(Context.SENSOR_SERVICE) as SensorManager
            sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
        }
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { endTrip(); stopSelf() }
            ACTION_BOOKMARK -> file?.let {
                SoloTripStore.append(it, JSONObject().put("t", System.currentTimeMillis()).put("bm", 1))
                LiveState.solo.value = LiveState.solo.value.copy(bookmarks = LiveState.solo.value.bookmarks + 1)
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        endTrip()
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this)
        (getSystemService(Context.SENSOR_SERVICE) as SensorManager).unregisterListener(this)
        running = false
        LiveState.solo.value = SoloStats()
        super.onDestroy()
    }

    override fun onLocationChanged(loc: Location) {
        val now = System.currentTimeMillis()
        lastFixAt = now
        val kph = if (loc.hasSpeed()) loc.speed * 3.6 else 0.0
        // auto start / stop
        if (file == null && kph > 15) { file = SoloTripStore.begin(this, now); distKm = 0.0; LiveState.solo.value = LiveState.solo.value.copy(recording = true, startedAt = now, bookmarks = 0) }
        if (kph < 3) stillSince = stillSince ?: now else stillSince = null
        if (file != null && stillSince != null && now - stillSince!! > 180_000) endTrip()
        // 0–60 mph (96.56 km/h) from a standstill
        if (kph < 2) { stoppedAt = now; launchFrom = null }
        else if (stoppedAt != null && launchFrom == null && kph >= 2) launchFrom = stoppedAt
        val lf = launchFrom
        if (lf != null && kph >= 96.56) {
            val sec = (now - lf) / 1000.0
            launchFrom = null; stoppedAt = null
            if (sec in 2.5..20.0) {
                HapticEngine.play(this, "hit60")
                file?.let { SoloTripStore.append(it, JSONObject().put("t", now).put("run", "0-60").put("sec", sec)) }
                val s = LiveState.solo.value
                LiveState.solo.value = s.copy(last060 = sec, best060 = minOf(sec, s.best060 ?: sec))
            }
        }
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
        if (b in 31..229) { hr = b; LiveState.heartRate.value = b }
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
        try { lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, Looper.getMainLooper()) } catch (_: Exception) {}
    }

    private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    private fun startInForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "ZLink solo trip", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n: Notification = Notification.Builder(this, CHANNEL)
            .setContentTitle("ZLink solo mode")
            .setContentText("Recording GPS and heart rate on the watch")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            var type = 0
            if (has(Manifest.permission.ACCESS_FINE_LOCATION)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            if (has(Manifest.permission.BODY_SENSORS)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
            startForeground(NOTIF_ID, n, type)
        } else {
            startForeground(NOTIF_ID, n)
        }
    }

    companion object {
        private const val CHANNEL = "solo"
        private const val NOTIF_ID = 42
        const val ACTION_STOP = "stop"
        const val ACTION_BOOKMARK = "bookmark"
        @Volatile var running = false

        fun start(c: Context) = ContextCompat.startForegroundService(c, Intent(c, WearBackgroundSessionService::class.java))
        fun stop(c: Context) { if (running) c.startService(Intent(c, WearBackgroundSessionService::class.java).setAction(ACTION_STOP)) }
        fun bookmark(c: Context) { if (running) c.startService(Intent(c, WearBackgroundSessionService::class.java).setAction(ACTION_BOOKMARK)) }
    }
}
