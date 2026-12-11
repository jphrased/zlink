package com.jay.zlinkdrive

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class DriveHttpException(val code: Int, msg: String) : IOException("Drive HTTP $code: $msg")

/**
 * Minimal Google Drive v3 REST client (HttpURLConnection, no extra libraries), drive.file scope:
 * ZLink only ever sees the files and folders it created.
 */
class DriveApi(private val token: String) {
  private val api = "https://www.googleapis.com/drive/v3"
  private val upload = "https://www.googleapis.com/upload/drive/v3"
  private val folderMime = "application/vnd.google-apps.folder"

  private fun open(url: String, method: String): HttpURLConnection {
    val c = URL(url).openConnection() as HttpURLConnection
    c.connectTimeout = 20_000; c.readTimeout = 60_000
    if (method == "PATCH") { c.requestMethod = "POST"; c.setRequestProperty("X-HTTP-Method-Override", "PATCH") } else c.requestMethod = method
    c.setRequestProperty("Authorization", "Bearer $token")
    return c
  }

  private fun body(c: HttpURLConnection): String = runCatching { (if (c.responseCode < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: "" }.getOrElse { "" }

  private fun json(method: String, url: String, payload: JSONObject? = null): JSONObject {
    val c = open(url, method)
    if (payload != null) {
      c.doOutput = true
      c.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
      c.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
    }
    val code = c.responseCode
    val text = body(c)
    if (code !in 200..299) throw DriveHttpException(code, text.take(300))
    return if (text.isBlank()) JSONObject() else JSONObject(text)
  }

  /** Folder by name under a parent ("root" for My Drive), created if missing. Cached ids are re-checked (trashed / deleted). */
  fun ensureFolder(ctx: Context, name: String, parent: String): String {
    val pref = "folder:$parent/$name"
    DriveStore.prefs(ctx).getString(pref, null)?.let { id ->
      val ok = runCatching { json("GET", "$api/files/$id?fields=id,trashed").optBoolean("trashed", false).not() }.getOrElse { e -> if (e is DriveHttpException && e.code == 404) false else throw e }
      if (ok) return id
    }
    val q = "name = '${name.replace("'", "\\'")}' and mimeType = '$folderMime' and '$parent' in parents and trashed = false"
    val found = json("GET", "$api/files?q=${URLEncoder.encode(q, "UTF-8")}&fields=files(id)&spaces=drive").optJSONArray("files")
    val id = if (found != null && found.length() > 0) found.getJSONObject(0).getString("id")
    else json("POST", "$api/files?fields=id", JSONObject().put("name", name).put("mimeType", folderMime).put("parents", JSONArray().put(parent))).getString("id")
    DriveStore.prefs(ctx).edit().putString(pref, id).apply()
    return id
  }

  /** Pre-generate a Drive file id, so a retried upload creates the same file instead of a duplicate. */
  fun generateId(): String = json("GET", "$api/files/generateIds?count=1&space=drive&type=files").getJSONArray("ids").getString(0)

  /**
   * Start a resumable upload session. create = new file with our pre-generated id (409 = it already exists,
   * the caller retries as an update); otherwise update the existing file's content + properties in place.
   */
  fun startSession(fileId: String, create: Boolean, meta: JSONObject, mime: String, length: Long): String {
    val url = if (create) "$upload/files?uploadType=resumable&fields=id" else "$upload/files/$fileId?uploadType=resumable&fields=id"
    val c = open(url, if (create) "POST" else "PATCH")
    c.doOutput = true
    c.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
    c.setRequestProperty("X-Upload-Content-Type", mime)
    c.setRequestProperty("X-Upload-Content-Length", length.toString())
    val m = JSONObject(meta.toString())
    if (create) m.put("id", fileId) else m.remove("parents") // parents can't be set on update
    c.outputStream.use { it.write(m.toString().toByteArray(Charsets.UTF_8)) }
    val code = c.responseCode
    if (code !in 200..299) throw DriveHttpException(code, body(c).take(300))
    return c.getHeaderField("Location") ?: throw IOException("Drive gave no upload session")
  }

  /** Bytes the session already has (resume point), or -1 when the session is gone (start a new one). */
  fun sessionOffset(session: String, total: Long): Long {
    val c = open(session, "PUT")
    c.doOutput = true
    c.setFixedLengthStreamingMode(0)
    c.setRequestProperty("Content-Range", "bytes */$total")
    c.outputStream.close()
    return when (c.responseCode) {
      200, 201 -> total
      308 -> c.getHeaderField("Range")?.substringAfter("-")?.toLongOrNull()?.plus(1) ?: 0L
      404, 410 -> -1
      else -> throw DriveHttpException(c.responseCode, body(c).take(300))
    }
  }

  /** Upload the file in 8 MiB chunks from `from`. Interrupted? the next attempt asks sessionOffset and carries on. */
  fun putChunks(session: String, file: File, from: Long, onProgress: (Long) -> Unit) {
    val total = file.length()
    val chunk = 8L * 1024 * 1024
    var off = from
    RandomAccessFile(file, "r").use { raf ->
      while (off < total) {
        val n = minOf(chunk, total - off)
        val buf = ByteArray(n.toInt())
        raf.seek(off); raf.readFully(buf)
        val c = open(session, "PUT")
        c.doOutput = true
        c.setFixedLengthStreamingMode(n)
        c.setRequestProperty("Content-Range", "bytes $off-${off + n - 1}/$total")
        c.outputStream.use { it.write(buf) }
        when (val code = c.responseCode) {
          200, 201 -> { onProgress(total); return }
          308 -> off = c.getHeaderField("Range")?.substringAfter("-")?.toLongOrNull()?.plus(1) ?: (off + n)
          else -> throw DriveHttpException(code, body(c).take(300))
        }
        onProgress(off)
      }
    }
  }
}
