package com.jay.zlinkwear

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Cabin sound level from the microphone, computed in memory and thrown away: each 50 ms buffer
 * is reduced to one RMS number and overwritten. Nothing is recorded, saved or sent.
 * The value is approximate SPL (dBFS + 94 offset, unweighted, uncalibrated): good for spotting
 * exhaust / spool peaks relative to each other, not for absolute dBA.
 */
object SoundMeter {
  @Volatile var level: Double? = null
    private set
  @Volatile private var running = false
  private var thread: Thread? = null

  @SuppressLint("MissingPermission")
  fun start(): Boolean {
    if (running) return true
    val rate = 16000
    val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (min <= 0) return false
    val rec = try {
      AudioRecord(MediaRecorder.AudioSource.UNPROCESSED, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate / 10))
    } catch (_: Exception) { return false }
    if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
    running = true
    thread = Thread {
      val buf = ShortArray(rate / 20) // 50 ms
      try {
        rec.startRecording()
        while (running) {
          val n = rec.read(buf, 0, buf.size)
          if (n <= 0) continue
          var sum = 0.0
          for (i in 0 until n) { val x = buf[i].toDouble(); sum += x * x }
          val rms = sqrt(sum / n)
          val db = if (rms < 1) 0.0 else 20 * log10(rms / 32767.0) + 94.0
          level = if (level == null) db else level!! * 0.6 + db * 0.4
          buf.fill(0) // audio never leaves this buffer
        }
      } catch (_: Exception) {
      } finally {
        try { rec.stop() } catch (_: Exception) {}
        rec.release()
        level = null
      }
    }.apply { name = "zlink-sound"; start() }
    return true
  }

  fun stop() { running = false; thread = null }
}
