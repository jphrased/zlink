package com.jay.zlinkdrive

import android.app.Activity
import android.content.Context
import androidx.work.WorkManager
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

/**
 * Phone → Google Drive trip inbox (drive.file scope: ZLink sees only what it creates).
 *  connect(): Google consent sheet (Identity AuthorizationClient); no client id in the app, Google matches the
 *             Android OAuth client registered for package com.jay.zlink + this APK's signing SHA-1.
 *  enqueue(job): add/replace a file in the on-disk queue and schedule the WorkManager upload.
 *  syncNow(unmeteredOnly), status(), drainResults(), disconnect().
 */
class ZLinkDriveModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var pending: Promise? = null
  private val reqCode = 7291

  private fun request() = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(DRIVE_FILE_SCOPE))).build()

  override fun definition() = ModuleDefinition {
    Name("ZLinkDrive")

    AsyncFunction("connect") { promise: Promise ->
      val activity: Activity = appContext.currentActivity ?: run { promise.reject("NO_ACTIVITY", "Open ZLink first", null); return@AsyncFunction }
      Identity.getAuthorizationClient(activity).authorize(request())
        .addOnSuccessListener { r ->
          if (r.hasResolution()) {
            pending = promise
            try { activity.startIntentSenderForResult(r.pendingIntent!!.intentSender, reqCode, null, 0, 0, 0, null) }
            catch (e: Exception) { pending = null; promise.reject("CONSENT_FAILED", e.message, e) }
          } else {
            DriveStore.prefs(context).edit().putBoolean("connected", true).putBoolean("needsConsent", false).apply()
            promise.resolve(mapOf("connected" to true))
          }
        }
        .addOnFailureListener { e -> promise.reject("AUTH_FAILED", explain(e), e) }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != reqCode) return@OnActivityResult
      val p = pending ?: return@OnActivityResult
      pending = null
      try {
        val r = Identity.getAuthorizationClient(context).getAuthorizationResultFromIntent(payload.data)
        val ok = r.accessToken != null
        DriveStore.prefs(context).edit().putBoolean("connected", ok).putBoolean("needsConsent", !ok).apply()
        p.resolve(mapOf("connected" to ok))
      } catch (e: Exception) { p.reject("CONSENT_DECLINED", explain(e), e) }
    }

    Function("enqueue") { jobJson: String, unmeteredOnly: Boolean ->
      DriveStore.put(context, JSONObject(jobJson))
      DriveSyncWorker.schedule(context, unmeteredOnly, false)
    }

    Function("syncNow") { unmeteredOnly: Boolean -> DriveSyncWorker.schedule(context, unmeteredOnly, true) }

    Function("status") {
      val prefs = DriveStore.prefs(context)
      val infos = runCatching { WorkManager.getInstance(context).getWorkInfosForUniqueWork(DriveSyncWorker.NAME).get() }.getOrNull().orEmpty()
      val w = infos.lastOrNull()
      mapOf(
        "connected" to prefs.getBoolean("connected", false),
        "needsConsent" to prefs.getBoolean("needsConsent", false),
        "pending" to DriveStore.all(context).size,
        "state" to (w?.state?.name ?: "IDLE"),
        "attempts" to (w?.runAttemptCount ?: 0),
        "unmeteredOnly" to prefs.getBoolean("unmeteredOnly", true),
        "lastError" to prefs.getString("lastError", null),
        "lastResult" to prefs.getString("lastResult", null),
        "bytes" to (w?.progress?.getLong("bytes", -1L) ?: -1L).toDouble(),
        "total" to (w?.progress?.getLong("total", -1L) ?: -1L).toDouble(),
      )
    }

    Function("drainResults") { DriveStore.drainResults(context) }

    Function("disconnect") {
      WorkManager.getInstance(context).cancelUniqueWork(DriveSyncWorker.NAME)
      DriveStore.forget(context)
    }
  }

  private fun explain(e: Exception): String {
    val m = e.message ?: e.toString()
    // 10 = DEVELOPER_ERROR: no Android OAuth client for this package + signing SHA-1 in the Google Cloud project
    return if (m.startsWith("10:") || m.contains("DEVELOPER_ERROR")) "Google doesn't recognise this app yet: add the Android OAuth client (package com.jay.zlink + SHA-1) in Google Cloud, see docs/google-drive-setup.md" else m
  }
}
