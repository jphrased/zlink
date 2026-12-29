package com.jay.zlink.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * The phone started a drive session. Wear OS doesn't let a background app open its screen, so
 * this posts a notification with one tap to open the cockpit (cues already work without it).
 */
object WakeNotice {
    private const val OPEN_WAIT_MS = 4_000L
    private val main by lazy { android.os.Handler(android.os.Looper.getMainLooper()) }
    /** The phone also opens the cockpit by itself (zlinkwatch://drive): this is only for when that didn't work. */
    fun showUnlessOpen(c: Context) { val app = c.applicationContext; main.postDelayed({ show(app) }, OPEN_WAIT_MS) }

    private fun show(c: Context) {
        if (LiveState.onScreen.value) return // already open: this notification would only buzz (once for every connect)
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
        val b = Notification.Builder(c, "wake")
            .setContentTitle("Calibrate shifter")
            .setContentText("Parked? Tap to start (N, 1–6, R, wheel)")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(pi).setAutoCancel(true)
            .setTimeoutAfter(300_000)
        // pops the watch app straight onto Calibrate Shifter where allowed; Android 14+ can revoke
        // USE_FULL_SCREEN_INTENT, and then it stays a normal high-importance notification (tap fallback)
        val allowed = fullScreenAllowed(Build.VERSION.SDK_INT) {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || nm.canUseFullScreenIntent()
        }
        if (allowed) b.setFullScreenIntent(pi, true)
        try { nm.notify(6, b.build()) } catch (_: SecurityException) {}
    }

    fun clear(c: Context) { c.getSystemService(NotificationManager::class.java)?.cancel(5) }
    fun clearCalibrate(c: Context) { c.getSystemService(NotificationManager::class.java)?.cancel(6) }

    /** Calibration asked for from the phone while the watch screen is dark: light it (the app then keeps it on). */
    @Suppress("DEPRECATION")
    fun wakeScreen(c: Context) {
        val pm = c.getSystemService(android.os.PowerManager::class.java) ?: return
        if (pm.isInteractive && !LiveState.ambient.value) return
        try {
            pm.newWakeLock(android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK or android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP, "zlink:calibrate").acquire(3_000L)
        } catch (_: Exception) {}
    }

    /**
     * Whether to attach the full-screen intent. Below API 34 the manifest permission is enough;
     * from 34 the user/system can deny it, so ask [canUse] (NotificationManager.canUseFullScreenIntent).
     * A failing check counts as denied, so the notification still posts without it.
     */
    internal fun fullScreenAllowed(sdkInt: Int, canUse: () -> Boolean): Boolean {
        if (sdkInt < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true
        return try { canUse() } catch (_: Exception) { false }
    }
}
