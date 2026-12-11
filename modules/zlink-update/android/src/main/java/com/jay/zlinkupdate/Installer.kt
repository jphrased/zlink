package com.jay.zlinkupdate

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File

/**
 * Android's PackageInstaller session API. The commit comes back as STATUS_PENDING_USER_ACTION with the system's
 * own "Do you want to update this app?" screen, which we start; Android then replaces ZLink (same package, same
 * signing key, higher versionCode only) and closes the old process.
 */
object Installer {
  @Volatile var sink: ((Map<String, Any?>) -> Unit)? = null
  fun emit(state: String, message: String? = null) { sink?.invoke(mapOf("state" to state, "message" to message)) }

  fun install(ctx: Context, apk: File) {
    val pi = ctx.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(ctx.packageName)
    val id = pi.createSession(params)
    pi.openSession(id).use { s ->
      s.openWrite("base.apk", 0, apk.length()).use { out ->
        apk.inputStream().use { it.copyTo(out) }
        s.fsync(out)
      }
      val intent = Intent(ctx, InstallResultReceiver::class.java).setPackage(ctx.packageName)
      // the system adds the status extras, so the PendingIntent must be mutable (explicit component = safe)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      s.commit(PendingIntent.getBroadcast(ctx, id, intent, flags).intentSender)
    }
    emit("committed")
  }

  fun build(ctx: Context): Long {
    val p = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    @Suppress("DEPRECATION")
    return if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
  }
}

class InstallResultReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        @Suppress("DEPRECATION")
        val confirm: Intent? = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else intent.getParcelableExtra(Intent.EXTRA_INTENT)
        try { ctx.startActivity(confirm!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); Installer.emit("prompt") }
        catch (e: Exception) { Installer.emit("failed", "Android didn't show the install prompt: ${e.message}") }
      }
      PackageInstaller.STATUS_SUCCESS -> Installer.emit("success")
      else -> {
        val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        Installer.emit(if (status == PackageInstaller.STATUS_FAILURE_ABORTED) "cancelled" else "failed", msg ?: "install failed ($status)")
      }
    }
  }
}

/** The NEW version receives this right after an update: a quiet "ZLink updated" notification that opens the app. */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    File(ctx.cacheDir, "zlink-updates").deleteRecursively()
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    nm.createNotificationChannel(NotificationChannel("updates", "App updates", NotificationManager.IMPORTANCE_DEFAULT))
    val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return
    val pi = PendingIntent.getActivity(ctx, 41, open, PendingIntent.FLAG_IMMUTABLE)
    val n = Notification.Builder(ctx, "updates")
      .setSmallIcon(android.R.drawable.stat_sys_download_done)
      .setContentTitle("ZLink updated")
      .setContentText("Build ${Installer.build(ctx)} is installed. Tap to open.")
      .setContentIntent(pi).setAutoCancel(true).build()
    try { nm.notify(41, n) } catch (_: SecurityException) {}
  }
}
