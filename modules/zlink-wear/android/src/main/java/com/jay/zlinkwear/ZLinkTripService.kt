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
      if (Build.VERSION.SDK_INT >= 29 && type != 0) startForeground(9, n, type) else if (Build.VERSION.SDK_INT < 29) startForeground(9, n) else stopSelf()
    } catch (_: Exception) { stopSelf() }
    return START_NOT_STICKY
  }

  private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

  companion object {
    fun start(c: Context, text: String) {
      try { c.startForegroundService(Intent(c, ZLinkTripService::class.java).putExtra("text", text)) } catch (_: Exception) {}
    }
    fun stop(c: Context) { c.stopService(Intent(c, ZLinkTripService::class.java)) }
  }
}
