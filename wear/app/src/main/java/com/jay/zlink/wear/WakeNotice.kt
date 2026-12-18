package com.jay.zlink.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/**
 * The phone started a drive session. Wear OS doesn't let a background app open its screen, so
 * this posts a notification with one tap to open the cockpit (cues already work without it).
 */
object WakeNotice {
    fun show(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake", "Drive started", NotificationManager.IMPORTANCE_HIGH))
        val pi = PendingIntent.getActivity(c, 3, Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(c, "wake")
            .setContentTitle("ZLink drive started")
            .setContentText("Tap to open the cockpit")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(pi).setAutoCancel(true)
            .setTimeoutAfter(120_000)
            .build()
        try { nm.notify(5, n) } catch (_: SecurityException) {}
    }

    /** Phone → "Calibrate shifter" (Coach tab): opens the watch straight on Calibrate Shifter (full-screen intent), else one tap. */
    fun showCalibrate(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake", "Drive started", NotificationManager.IMPORTANCE_HIGH))
        val i = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(MainActivity.EXTRA_CALIBRATE, true)
        val pi = PendingIntent.getActivity(c, 4, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(c, "wake")
            .setContentTitle("Calibrate shifter")
            .setContentText("Parked? Tap to start (N, 1–6, R, wheel)")
            .setSmallIcon(R.drawable.ic_launcher)
            .setCategory(Notification.CATEGORY_ALARM)
            // pops the watch app straight onto Calibrate Shifter (where Wear OS allows it); the tap stays as fallback
            .setFullScreenIntent(pi, true)
            .setContentIntent(pi).setAutoCancel(true)
            .setTimeoutAfter(300_000)
            .build()
        try { nm.notify(6, n) } catch (_: SecurityException) {}
    }
}
