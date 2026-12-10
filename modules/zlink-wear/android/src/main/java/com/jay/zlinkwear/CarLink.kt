package com.jay.zlinkwear

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings

/**
 * Zero-touch trips: notices when the phone connects to the car's head unit over Bluetooth
 * (the device picked in Garage, e.g. "NISSAN Z" / "MY-CAR") and when it disconnects.
 *  - connected: opens ZLink if "Display over other apps" is allowed (Android blocks background
 *    app starts otherwise), else posts a notification you tap once. ZLink then starts a session.
 *  - disconnected: JS finishes the trip 90 s later (unless the car reconnects).
 */
object CarLink {
  private const val PREFS = "zlink_car"
  @Volatile var connectedAt: Long = 0L
  @Volatile var disconnectedAt: Long = 0L

  fun carName(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("name", null)
  fun carAddress(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("address", null)
  fun setCar(c: Context, name: String?, address: String?) =
    c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("name", name).putString("address", address).apply()

  fun matches(c: Context, d: BluetoothDevice): Boolean {
    val addr = carAddress(c)
    if (addr != null) return d.address.equals(addr, ignoreCase = true)
    val name = try { d.name } catch (_: SecurityException) { null } ?: return false
    val saved = carName(c)
    return if (saved != null) name.equals(saved, ignoreCase = true)
    else name.contains("NISSAN", true) || name.contains("MY-CAR", true) || name.contains("MY CAR", true)
  }

  fun onCarConnected(c: Context) {
    connectedAt = System.currentTimeMillis()
    ZLinkBridge.dispatch("/zlink/car_bt", "{\"connected\":true}")
    if (ZLinkBridge.sink != null) return // app is running: JS handles it
    val launch = c.packageManager.getLaunchIntentForPackage(c.packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); putExtra("zlinkAutoStart", "car")
    } ?: return
    if (Settings.canDrawOverlays(c)) { try { c.startActivity(launch); return } catch (_: Exception) {} }
    val nm = c.getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel("car", "Car connected", NotificationManager.IMPORTANCE_HIGH))
    val pi = PendingIntent.getActivity(c, 1, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val n = android.app.Notification.Builder(c, "car")
      .setContentTitle("Your Z is connected")
      .setContentText("Tap to start recording this drive")
      .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
      .setContentIntent(pi).setAutoCancel(true).build()
    try { nm.notify(77, n) } catch (_: SecurityException) {}
  }

  fun onCarDisconnected() {
    disconnectedAt = System.currentTimeMillis()
    ZLinkBridge.dispatch("/zlink/car_bt", "{\"connected\":false}")
  }
}

class CarBluetoothReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    val d: BluetoothDevice = (if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
      else @Suppress("DEPRECATION") i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)) ?: return
    if (!CarLink.matches(c, d)) return
    when (i.action) {
      BluetoothDevice.ACTION_ACL_CONNECTED -> CarLink.onCarConnected(c)
      BluetoothDevice.ACTION_ACL_DISCONNECTED -> CarLink.onCarDisconnected()
    }
  }
}
