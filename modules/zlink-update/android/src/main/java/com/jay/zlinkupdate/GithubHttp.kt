package com.jay.zlinkupdate

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Plain HTTPS against the private GitHub repo.
 * - The token goes ONLY to api.github.com. Release asset downloads answer with a 302 to a short-lived signed
 *   storage URL on another host; redirects are followed by hand so the token is never sent there.
 * - Downloads go to a ".part" file, are checked against the manifest's SHA-256 and size, then renamed.
 */
object GithubHttp {
  class HttpError(val code: Int, message: String) : IOException(message)

  private fun open(url: String, token: String?, accept: String): HttpURLConnection {
    var u = URL(url)
    repeat(6) {
      if (u.protocol != "https") throw IOException("refusing non-HTTPS URL")
      val c = u.openConnection() as HttpURLConnection
      c.instanceFollowRedirects = false
      c.connectTimeout = 15_000
      c.readTimeout = 30_000
      c.setRequestProperty("Accept", accept)
      c.setRequestProperty("User-Agent", "ZLink-Updater")
      if (u.host == "api.github.com") {
        c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
        if (!token.isNullOrBlank()) c.setRequestProperty("Authorization", "Bearer $token")
      }
      val code = c.responseCode
      if (code in 300..399) {
        val loc = c.getHeaderField("Location") ?: throw HttpError(code, "redirect without a location")
        c.disconnect()
        u = URL(u, loc)
        return@repeat
      }
      if (code >= 400) {
        val body = runCatching { c.errorStream?.bufferedReader()?.readText() }.getOrNull()?.take(300) ?: ""
        c.disconnect()
        throw HttpError(code, "HTTP $code $body".trim())
      }
      return c
    }
    throw IOException("too many redirects")
  }

  fun text(url: String, token: String?, accept: String): String {
    val c = open(url, token, accept)
    try { return c.inputStream.bufferedReader().readText() } finally { c.disconnect() }
  }

  /** Download to [dest] with SHA-256 + size check. [progress] gets (bytes, total) about every 256 KB. */
  fun download(url: String, token: String?, dest: File, sha256: String, size: Long, progress: (Long, Long) -> Unit): File {
    dest.parentFile?.mkdirs()
    val part = File(dest.path + ".part")
    val md = MessageDigest.getInstance("SHA-256")
    val c = open(url, token, "application/octet-stream")
    var n = 0L
    try {
      c.inputStream.use { input ->
        part.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          var next = 0L
          while (true) {
            val r = input.read(buf)
            if (r < 0) break
            out.write(buf, 0, r); md.update(buf, 0, r); n += r
            if (n >= next) { progress(n, size); next = n + 256 * 1024 }
          }
        }
      }
    } finally { c.disconnect() }
    val hex = md.digest().joinToString("") { "%02x".format(it) }
    if ((size > 0 && n != size) || !hex.equals(sha256, ignoreCase = true)) {
      part.delete()
      throw IOException("Download didn't match the release manifest (got $n bytes). A new build may be publishing right now: try again in a few minutes.")
    }
    progress(n, size)
    dest.delete()
    if (!part.renameTo(dest)) throw IOException("could not save the download")
    return dest
  }
}
