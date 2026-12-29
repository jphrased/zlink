package com.jay.zlinkwear

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Foreground service that keeps ZLink alive while a drive session runs with the screen off or
 * another app (Maps, Android Auto) in front. Shows an ongoing "Recording drive" notification.
 */
class ZLinkTripService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val nm = getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel("trip", "Drive recording", NotificationManager.IMPORTANCE_LOW))
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    val n = Notification.Builder(this, "trip")
      .setContentTitle("ZLink")
      .setContentText(intent?.getStringExtra("text") ?: "Recording drive")
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentIntent(open).setOngoing(true).build()
    var type = 0
    if (Build.VERSION.SDK_INT >= 29) {
      if (has(Manifest.permission.ACCESS_FINE_LOCATION)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
      if (Build.VERSION.SDK_INT < 31 || has(Manifest.permission.BLUETOOTH_CONNECT)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
    }
    try {
      if (Build.VERSION.SDK_INT >= 29 && type != 0) {
        // opened by the car with the phone locked, Android refuses the location part: keep the drive running without it
        // (engine.onAppState asks again once ZLink is on screen)
        try { startForeground(9, n, type) } catch (e: Exception) {
          val rest = type and ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION.inv()
          if (rest == 0 || rest == type) throw e
          startForeground(9, n, rest); type = rest
        }
        state = "running (" + typeLabel(type) + ")" }
      else if (Build.VERSION.SDK_INT < 29) { startForeground(9, n); state = "running" }
      else { state = "not started: no location or Bluetooth permission"; stopSelf() }
    } catch (e: Exception) { state = "refused by Android: " + (e.javaClass.simpleName) + (e.message?.let { " " + it.take(120) } ?: ""); stopSelf() }
    return START_NOT_STICKY
  }

  private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
  private fun typeLabel(t: Int): String = listOfNotNull(
    if (Build.VERSION.SDK_INT >= 29 && (t and ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) != 0) "location" else null,
    if (Build.VERSION.SDK_INT >= 29 && (t and ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE) != 0) "connectedDevice" else null,
  ).joinToString("+")

  override fun onDestroy() { if (state.startsWith("running")) state = "stopped"; super.onDestroy() }

  companion object {
    /**
     * What the "Recording drive" foreground service last did, for the drive black box (Dec 18 drive: the app froze
     * for 9.5 min while idling and GPS + G-sensor kept pausing, and nothing said whether this service was running).
     */
    @Volatile var state = "never started"
    fun start(c: Context, text: String) {
      try { c.startForegroundService(Intent(c, ZLinkTripService::class.java).putExtra("text", text)); if (!state.startsWith("running")) state = "starting" }
      catch (e: Exception) { state = "refused by Android: " + e.javaClass.simpleName + (e.message?.let { " " + it.take(120) } ?: "") }
    }
    fun stop(c: Context) { c.stopService(Intent(c, ZLinkTripService::class.java)) }
  }
}
