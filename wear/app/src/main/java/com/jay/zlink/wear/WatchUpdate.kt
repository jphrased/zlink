package com.jay.zlink.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.io.File

/**
 * Watch app updates, pushed by the phone (the phone downloads ZLink-Wear.apk from the GitHub release).
 *  1. Phone opens channel /zlink/update_apk/<build>. Ignored unless <build> is newer than this app.
 *  2. Saved to files/update/, checked (same package, versionCode = <build>), then a notification:
 *     "ZLink update ready". Opening the app (or tapping it) starts the install.
 *  3. Android's own installer asks on the watch. Wear OS never installs silently.
 *  If "Install unknown apps" isn't allowed for ZLink on the watch, the watch opens that setting when it
 *  exists; on watches without the screen, one ADB command turns it on (see docs/updates.md).
 */
object WatchUpdate {
    const val PREFIX = "/zlink/update_apk/"
    private const val DIR = "update"
    @Volatile private var prompted: Pair<Long, Long>? = null // build, at
    @Volatile private var askedPermissionFor: Long = -1L

    /** Pure rules (unit-tested). */
    fun buildFromPath(path: String): Long? = if (path.startsWith(PREFIX)) path.removePrefix(PREFIX).toLongOrNull() else null
    fun buildFromName(name: String): Long? = Regex("^zlink-wear-(\\d+)\\.apk$").find(name)?.groupValues?.get(1)?.toLongOrNull()
    fun shouldAccept(incoming: Long?, own: Long): Boolean = incoming != null && incoming > own
    fun shouldPrompt(build: Long, last: Pair<Long, Long>?, now: Long): Boolean = last == null || last.first != build || now - last.second > 10 * 60_000L

    @Suppress("DEPRECATION")
    private fun code(p: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    fun ownBuild(c: Context): Long = runCatching { code(c.packageManager.getPackageInfo(c.packageName, 0)) }.getOrDefault(0L)

    /**
     * Play services writes the file itself (receiveFile), so the transfer carries on when Android freezes or stops
     * this app in the background; [received] runs when the phone has sent everything.
     */
    fun receive(ctx: Context, channel: ChannelClient.Channel) {
        val c = ctx.applicationContext
        val client = Wearable.getChannelClient(c)
        val build = buildFromPath(channel.path)
        if (build == null || !shouldAccept(build, ownBuild(c))) {
            if (build != null) status(c, "failed", build, "The watch already has build ${ownBuild(c)}.")
            client.close(channel)
            return
        }
        val dir = File(c.filesDir, DIR).apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        SessionLog.add("update", "receiving build $build")
        LiveState.updateReady.value = 0L // so the same build sent twice is offered twice
        client.receiveFile(channel, Uri.fromFile(part(c, build)), false).addOnFailureListener { e ->
            status(c, "failed", build, "The watch couldn't save the file: ${e.message}")
            client.close(channel)
        }
    }

    private fun part(c: Context, build: Long) = File(File(c.filesDir, DIR), "zlink-wear-$build.apk.part")

    /** The phone's side of the transfer ended (service callback, off the main thread): check the file, then offer it. */
    fun received(ctx: Context, channel: ChannelClient.Channel, closeReason: Int) {
        val c = ctx.applicationContext
        val build = buildFromPath(channel.path) ?: return
        val part = part(c, build)
        if (!part.exists()) return // refused above
        try {
            if (closeReason != ChannelClient.ChannelCallback.CLOSE_REASON_NORMAL) {
                val got = part.length() / 1024
                part.delete()
                status(c, "failed", build, "The transfer was cut off after $got KB. Keep the watch near the phone and send it again.")
                return
            }
            val apk = File(part.parentFile, "zlink-wear-$build.apk")
            if (!part.renameTo(apk)) throw IllegalStateException("couldn't save the file")
            val info = c.packageManager.getPackageArchiveInfo(apk.path, 0)
            if (info == null || info.packageName != c.packageName || code(info) != build) {
                val got = apk.length() / 1024
                apk.delete()
                status(c, "failed", build, "The file didn't check out on the watch (wrong or incomplete, $got KB).")
                return
            }
            SessionLog.add("update", "build $build saved")
            LiveState.syncNote.value = "Update ready: build $build"
            status(c, "received", build, null)
            notifyReady(c, build)
            LiveState.updateReady.value = build
        } catch (e: Exception) {
            status(c, "failed", build, e.message)
        } finally {
            Wearable.getChannelClient(c).close(channel)
        }
    }

    /** Newest saved update that is still newer than this app; older leftovers are deleted. */
    fun pending(c: Context): Pair<Long, File>? {
        val own = ownBuild(c)
        val files = File(c.filesDir, DIR).listFiles() ?: return null
        var best: Pair<Long, File>? = null
        for (f in files) {
            if (f.name.endsWith(".part")) continue // still arriving
            val b = buildFromName(f.name)
            if (b == null || b <= own) { f.delete(); continue }
            if (best == null || b > best.first) best = b to f
        }
        return best
    }

    /** Called when the watch app comes to the front: ask to install a waiting update (at most every 10 min per build). */
    fun maybePrompt(c: Context) {
        val (build, f) = pending(c) ?: return
        val now = System.currentTimeMillis()
        val allowed = c.packageManager.canRequestPackageInstalls()
        // back from the "Install unknown apps" screen with it switched on: go straight to the install
        val justAllowed = allowed && askedPermissionFor == build
        if (!justAllowed && !shouldPrompt(build, prompted, now)) return
        askedPermissionFor = -1L
        if (!allowed) {
            val opened = runCatching {
                c.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }.isSuccess
            LiveState.syncNote.value = if (opened) "Allow installs from ZLink, then reopen" else "Allow installs: see phone"
            if (opened) askedPermissionFor = build
            status(c, "needs_permission", build, null) // the phone says so either way: some watches open an empty screen
            prompted = build to now
            return
        }
        prompted = build to now
        Thread {
            try { install(c, f) } catch (e: Exception) { status(c, "failed", build, e.message) }
        }.start()
    }

    private fun install(ctx: Context, apk: File) {
        val pi = ctx.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(ctx.packageName)
        val id = pi.createSession(params)
        pi.openSession(id).use { s ->
            s.openWrite("base.apk", 0, apk.length()).use { out ->
                apk.inputStream().use { it.copyTo(out) }
                s.fsync(out)
            }
            val intent = Intent(ctx, UpdateInstallReceiver::class.java).setPackage(ctx.packageName)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            s.commit(PendingIntent.getBroadcast(ctx, id, intent, flags).intentSender)
        }
    }

    private fun notifyReady(c: Context, build: Long) {
        val nm = c.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel("updates", "App updates", NotificationManager.IMPORTANCE_DEFAULT))
        val pi = PendingIntent.getActivity(c, 7, Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(c, "updates")
            .setContentTitle("ZLink update ready")
            .setContentText("Build $build. Tap to install")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(pi).setAutoCancel(true)
            .build()
        try { nm.notify(8, n) } catch (_: SecurityException) {}
    }

    /** Tell the phone (Garage → App updates shows it). */
    fun status(c: Context, state: String, build: Long?, message: String?) {
        val body = JSONObject().put("state", state).put("build", build ?: -1).put("message", message ?: "").toString().toByteArray(Charsets.UTF_8)
        val send = { nodes: Collection<Node> -> nodes.forEach { Wearable.getMessageClient(c).sendMessage(it.id, "/zlink/update_status", body) } }
        val anyPhone = { Wearable.getNodeClient(c).connectedNodes.addOnSuccessListener { send(it) }; Unit }
        Wearable.getCapabilityClient(c).getCapability("zlink_phone", CapabilityClient.FILTER_REACHABLE)
            .addOnSuccessListener { cap -> if (cap.nodes.isEmpty()) anyPhone() else send(cap.nodes) }
            .addOnFailureListener { anyPhone() }
    }
}

/** PackageInstaller result: show Android's confirm screen, or report the outcome to the phone. */
class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        when (val st = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm: Intent? = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else intent.getParcelableExtra(Intent.EXTRA_INTENT)
                runCatching { c.startActivity(confirm!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    .onFailure { WatchUpdate.status(c, "failed", null, "The watch didn't show the install prompt: ${it.message}") }
            }
            PackageInstaller.STATUS_SUCCESS -> WatchUpdate.status(c, "installed", WatchUpdate.ownBuild(c), null)
            PackageInstaller.STATUS_FAILURE_ABORTED -> LiveState.syncNote.value = "Update postponed"
            else -> WatchUpdate.status(c, "failed", null, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "install failed ($st)")
        }
    }
}
