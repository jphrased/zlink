package com.jay.zlinkdrive

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Upload queue on disk (survives app kills and reboots): one JSON job per logical file ("trip:<uuid>",
 * "doc:baseline", "doc:maintenance"…). A newer revision of the same file replaces the waiting job but keeps
 * its pre-generated Drive file id, so the trip is never duplicated in Drive: revision 2 overwrites revision 1
 * in place (Drive keeps its own version history).
 */
object DriveStore {
  private fun dir(c: Context) = File(c.filesDir, "zlink_drive/jobs").apply { mkdirs() }
  private fun resultsFile(c: Context) = File(c.filesDir, "zlink_drive/results.json")
  fun prefs(c: Context): SharedPreferences = c.getSharedPreferences("zlink_drive", Context.MODE_PRIVATE)

  private fun safe(key: String) = key.replace(Regex("[^A-Za-z0-9._-]"), "_")
  private fun jobFile(c: Context, key: String) = File(dir(c), safe(key) + ".json")

  @Synchronized fun put(c: Context, job: JSONObject) {
    val key = job.getString("key")
    val old = jobFile(c, key).takeIf { it.exists() }?.let { runCatching { JSONObject(it.readText()) }.getOrNull() }
    // a resumable session is only valid for the exact bytes it started with
    if (old != null && old.optString("sha256") == job.optString("sha256")) {
      if (old.has("session")) job.put("session", old.getString("session"))
    }
    job.put("queuedAt", System.currentTimeMillis())
    val tmp = File(dir(c), safe(key) + ".tmp")
    tmp.writeText(job.toString()); tmp.renameTo(jobFile(c, key))
  }

  @Synchronized fun update(c: Context, job: JSONObject) {
    val f = jobFile(c, job.getString("key"))
    if (!f.exists()) return // replaced or removed meanwhile
    val cur = runCatching { JSONObject(f.readText()) }.getOrNull() ?: return
    if (cur.optString("sha256") != job.optString("sha256")) return // a newer revision arrived: leave it
    f.writeText(job.toString())
  }

  @Synchronized fun remove(c: Context, job: JSONObject) {
    val f = jobFile(c, job.getString("key"))
    val cur = runCatching { JSONObject(f.readText()) }.getOrNull()
    if (cur == null || cur.optString("sha256") == job.optString("sha256")) f.delete()
  }

  @Synchronized fun all(c: Context): List<JSONObject> =
    (dir(c).listFiles { f -> f.name.endsWith(".json") } ?: emptyArray()).sortedBy { it.lastModified() }.mapNotNull { runCatching { JSONObject(it.readText()) }.getOrNull() }

  /** Drive file id for a logical file (pre-generated once, reused forever). */
  fun fileId(c: Context, key: String): String? = prefs(c).getString("file:$key", null)
  fun setFileId(c: Context, key: String, id: String) = prefs(c).edit().putString("file:$key", id).apply()
  fun created(c: Context, key: String) = prefs(c).getBoolean("created:$key", false)
  fun setCreated(c: Context, key: String) = prefs(c).edit().putBoolean("created:$key", true).apply()

  @Synchronized fun addResult(c: Context, r: JSONObject) {
    val f = resultsFile(c)
    val arr = runCatching { JSONArray(f.readText()) }.getOrElse { JSONArray() }
    arr.put(r.put("at", System.currentTimeMillis()))
    while (arr.length() > 200) arr.remove(0)
    f.parentFile?.mkdirs(); f.writeText(arr.toString())
    prefs(c).edit().putString("lastResult", r.toString()).apply()
  }

  @Synchronized fun drainResults(c: Context): String {
    val f = resultsFile(c)
    val s = runCatching { f.readText() }.getOrElse { "[]" }
    f.delete()
    return s
  }

  /** Forget folder ids and file ids (after "Disconnect Google Drive"). Files already in Drive stay there. */
  fun forget(c: Context) {
    prefs(c).edit().clear().apply()
    dir(c).listFiles()?.forEach { it.delete() }
  }
}
