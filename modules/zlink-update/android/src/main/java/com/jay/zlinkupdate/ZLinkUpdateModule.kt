package com.jay.zlinkupdate

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * In-app updater (JS side: src/update/updater.ts).
 *  buildInfo()                      this APK's versionCode (= CI build number) and versionName
 *  fetchText(url, token, accept)    GitHub API GET (release JSON, the zlink-version.json asset)
 *  download(url, token, name, sha256, size) → local path; "progress" events {name, bytes, total}
 *  canInstall() / openInstallPermission()   Android's one-time "Install unknown apps" switch for ZLink
 *  install(path)                    PackageInstaller session; "install" events {state, message}
 *  archiveInfo(path)                package + versionCode of a downloaded APK (sanity check before install/push)
 */
class ZLinkUpdateModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private fun dir() = File(context.cacheDir, "zlink-updates")

  private fun fail(promise: Promise, e: Throwable) {
    if (e is GithubHttp.HttpError) promise.reject("E_HTTP_${e.code}", e.message, e)
    else promise.reject("E_UPDATE", e.message ?: e.javaClass.simpleName, e)
  }

  override fun definition() = ModuleDefinition {
    Name("ZLinkUpdate")
    Events("progress", "install")

    OnCreate { Installer.sink = { m -> sendEvent("install", m) } }
    OnDestroy { Installer.sink = null }

    Function("buildInfo") {
      val p = context.packageManager.getPackageInfo(context.packageName, 0)
      mapOf("build" to Installer.build(context).toDouble(), "version" to (p.versionName ?: ""))
    }

    AsyncFunction("fetchText") { url: String, token: String, accept: String, promise: Promise ->
      Thread { try { promise.resolve(GithubHttp.text(url, token, accept)) } catch (e: Throwable) { fail(promise, e) } }.start()
    }

    AsyncFunction("download") { url: String, token: String, name: String, sha256: String, size: Double, promise: Promise ->
      Thread {
        try {
          val safe = name.filter { it.isLetterOrDigit() || it == '-' || it == '_' || it == '.' }.ifEmpty { "update.apk" }
          val f = GithubHttp.download(url, token, File(dir(), safe), sha256, size.toLong()) { n, total ->
            sendEvent("progress", mapOf("name" to name, "bytes" to n.toDouble(), "total" to total.toDouble()))
          }
          promise.resolve(f.absolutePath)
        } catch (e: Throwable) { fail(promise, e) }
      }.start()
    }

    Function("canInstall") { context.packageManager.canRequestPackageInstalls() }

    Function("openInstallPermission") {
      val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(i)
    }

    Function("archiveInfo") { path: String ->
      val p = context.packageManager.getPackageArchiveInfo(path, 0)
      @Suppress("DEPRECATION")
      val code = if (p == null) -1L else if (android.os.Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
      mapOf("package" to p?.packageName, "build" to code.toDouble())
    }

    AsyncFunction("install") { path: String, promise: Promise ->
      Thread {
        try {
          val f = File(path)
          if (!f.exists()) throw IllegalStateException("downloaded update is gone, check again")
          Installer.install(context, f)
          promise.resolve(null)
        } catch (e: Throwable) { fail(promise, e) }
      }.start()
    }

    Function("cleanup") { dir().deleteRecursively() }
  }
}
