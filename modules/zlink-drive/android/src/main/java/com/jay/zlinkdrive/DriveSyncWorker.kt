package com.jay.zlinkdrive

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream

const val DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"

/** Thrown when Google needs the person to tap through consent again (first use, revoked, or a Testing-mode app's 7-day expiry). */
class NeedsConsent : Exception("Google Drive needs you to reconnect (Garage → Cloud & Backup)")

/** Silent access token for drive.file, or NeedsConsent. Blocking: call off the main thread. */
fun driveToken(ctx: Context): String {
  val req = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(DRIVE_FILE_SCOPE))).build()
  val r = Tasks.await(Identity.getAuthorizationClient(ctx).authorize(req), 30, TimeUnit.SECONDS)
  if (r.hasResolution()) throw NeedsConsent()
  return r.accessToken ?: throw NeedsConsent()
}

/**
 * Drains the upload queue into the person's Google Drive:
 *   My Drive / ZLink / trips | baseline | maintenance
 * Each job: pre-generated file id (kept forever for that trip/doc), resumable session (kept with the job),
 * chunked PUT; an interruption resumes from the byte Drive has. Network: unmetered (Wi-Fi) by default, or any
 * connection when the person allowed cellular. Transient errors retry with exponential backoff.
 */
class DriveSyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
  override fun doWork(): Result {
    val c = applicationContext
    val jobs = DriveStore.all(c)
    if (jobs.isEmpty()) return Result.success()
    val token = try { driveToken(c) } catch (e: NeedsConsent) {
      DriveStore.prefs(c).edit().putBoolean("needsConsent", true).apply()
      DriveStore.addResult(c, JSONObject().put("key", "*").put("status", "needs_consent").put("error", e.message))
      return Result.failure()
    } catch (e: Exception) { return retryOrFail(e) }
    DriveStore.prefs(c).edit().putBoolean("needsConsent", false).apply()
    val api = DriveApi(token)
    val folders = HashMap<String, String>()
    for (job in jobs) {
      if (isStopped) return Result.retry()
      try {
        uploadOne(c, api, job, folders)
      } catch (e: DriveHttpException) {
        if (e.code == 401) return Result.retry() // token went stale mid-run: fresh one next attempt
        if (e.code in 400..499 && e.code != 403 && e.code != 408 && e.code != 429) {
          // permanent for this job (bad metadata, deleted parent…): report it, drop the session, keep the job for the next revision
          job.remove("session"); DriveStore.update(c, job)
          DriveStore.addResult(c, JSONObject().put("key", job.getString("key")).put("revision", job.optInt("revision")).put("status", "error").put("error", e.message).put("stack", e.stackTraceToString().take(1500)))
          continue
        }
        return retryOrFail(e)
      } catch (e: IOException) { return retryOrFail(e) }
    }
    return if (DriveStore.all(c).isEmpty()) Result.success() else Result.retry()
  }

  private fun retryOrFail(e: Exception): Result {
    DriveStore.prefs(applicationContext).edit().putString("lastError", e.message ?: e.toString()).apply()
    val retry = runAttemptCount < 12
    // drive black box (src/sync/driveSync.ts applyResults): every retry / give-up, with the Kotlin stack
    DriveStore.addResult(applicationContext, JSONObject().put("key", "*").put("status", if (retry) "retry" else "failed")
      .put("attempt", runAttemptCount + 1).put("error", e.message ?: e.toString()).put("stack", e.stackTraceToString().take(1500)))
    return if (retry) Result.retry() else Result.failure()
  }

  private fun uploadOne(c: Context, api: DriveApi, job: JSONObject, folders: HashMap<String, String>) {
    val key = job.getString("key")
    val file = File(job.getString("localPath"))
    if (!file.exists()) { DriveStore.remove(c, job); return }
    val folderName = job.optString("folder", "trips")
    val root = folders.getOrPut("ZLink") { api.ensureFolder(c, "ZLink", "root") }
    val parent = folders.getOrPut(folderName) { api.ensureFolder(c, folderName, root) }
    val fileId = DriveStore.fileId(c, key) ?: api.generateId().also { DriveStore.setFileId(c, key, it) }
    val mime = job.optString("mime", "application/json")
    val meta = JSONObject().put("name", job.getString("name")).put("mimeType", mime).put("parents", org.json.JSONArray().put(parent))
      .put("description", job.optString("description", "ZLink"))
      .put("appProperties", job.optJSONObject("appProperties") ?: JSONObject())
    val total = file.length()
    var session = job.optString("session", "").ifEmpty { null }
    var from = 0L
    if (session != null) {
      from = api.sessionOffset(session, total)
      if (from < 0) { session = null; from = 0 }
    }
    if (session == null) {
      val create = !DriveStore.created(c, key)
      session = try { api.startSession(fileId, create, meta, mime, total) } catch (e: DriveHttpException) {
        if (create && e.code == 409) { DriveStore.setCreated(c, key); api.startSession(fileId, false, meta, mime, total) } else throw e
      }
      job.put("session", session); DriveStore.update(c, job)
    }
    if (from < total) api.putChunks(session!!, file, from) { off -> setProgressAsync(androidx.work.Data.Builder().putString("key", key).putLong("bytes", off).putLong("total", total).build()) }
    DriveStore.setCreated(c, key)
    val zip = zippedCopy(file, job)
    if (zip != null) DriveStore.put(c, zip) // on the queue first: an interruption now still sends it later
    DriveStore.remove(c, job)
    if (job.optBoolean("deleteAfter", true)) file.delete()
    DriveStore.addResult(c, JSONObject().put("key", key).put("revision", job.optInt("revision")).put("sha256", job.optString("sha256")).put("fileId", fileId).put("status", "uploaded").put("bytes", total))
    if (zip != null) uploadOne(c, api, zip, folders)
  }

  /** The job for a zipped copy of a file over gzipOver bytes (src/sync/driveSync.ts), or null. */
  private fun zippedCopy(file: File, job: JSONObject): JSONObject? {
    val name = job.optString("gzipName", "")
    if (name.isEmpty() || file.length() <= job.optLong("gzipOver", Long.MAX_VALUE)) return null
    val gz = File(file.path + ".gz")
    GZIPOutputStream(gz.outputStream()).use { out -> file.inputStream().use { it.copyTo(out) } }
    return JSONObject().put("key", "gz:" + job.getString("key")).put("localPath", gz.path).put("name", name).put("folder", "zipped") // not in trips: Studio lists every file there
      .put("mime", "application/gzip").put("revision", job.optInt("revision")).put("sha256", "gz-" + job.optString("sha256"))
      .put("appProperties", JSONObject().put("zlinkZip", "1"))
  }

  companion object {
    const val NAME = "zlink-drive-sync"

    /** Queue the worker. replace = apply new network rules now (Sync Now, toggles); otherwise keep a waiting run. */
    fun schedule(c: Context, unmeteredOnly: Boolean, replace: Boolean) {
      DriveStore.prefs(c).edit().putBoolean("unmeteredOnly", unmeteredOnly).apply()
      val req = OneTimeWorkRequestBuilder<DriveSyncWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(if (unmeteredOnly) NetworkType.UNMETERED else NetworkType.CONNECTED).build())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
        .addTag(NAME)
        .build()
      WorkManager.getInstance(c).enqueueUniqueWork(NAME, if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, req)
    }
  }
}
