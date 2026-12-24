package com.jay.zlinksound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.SoundPool
import android.os.Build

/**
 * ZLink's short sounds: one SoundPool, decoded into memory once, so a play never touches the disk or the UI thread.
 * It never asks for audio focus, so Spotify keeps playing at its own volume and the sound is mixed on top.
 * USAGE_MEDIA: follows the media volume and wherever media is routed (phone speaker, car Bluetooth).
 */
internal class SoundBoard(private val context: Context) {
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val attrs = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()
  private var pool: SoundPool? = null
  private val ids = HashMap<String, Int>()
  private val ready = HashSet<Int>()

  @Synchronized fun load() {
    if (pool != null) return
    val p = SoundPool.Builder().setMaxStreams(3).setAudioAttributes(attrs).build()
    p.setOnLoadCompleteListener { _, id, status -> if (status == 0) synchronized(this) { ready.add(id) } }
    pool = p
    for ((name, res) in RES) ids[name] = p.load(context, res, 1)
  }

  @Synchronized fun release() {
    pool?.release()
    pool = null
    ids.clear()
    ready.clear()
  }

  /** Phone on ring (not silent or vibrate) and no call ringing or going on. */
  fun audible(): Boolean = audio.ringerMode == AudioManager.RINGER_MODE_NORMAL && audio.mode == AudioManager.MODE_NORMAL

  /** Media is going out over Bluetooth (car or headphones), where clicks would land late. */
  fun onBluetooth(): Boolean {
    val out = if (Build.VERSION.SDK_INT >= 33) audio.getAudioDevicesForAttributes(attrs)
    else audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
    return out.any { it.type in BLUETOOTH }
  }

  @Synchronized fun play(name: String, volume: Float): Boolean {
    val id = ids[name] ?: return false
    if (id !in ready) return false
    val v = volume.coerceIn(0f, 1f)
    return (pool?.play(id, v, v, if (name == "ignition" || name == "resolution") 2 else 1, 0, 1f) ?: 0) != 0
  }

  private companion object {
    val RES = mapOf(
      "ignition" to R.raw.zl_ignition, "handshake" to R.raw.zl_handshake, "precision" to R.raw.zl_precision, "selector" to R.raw.zl_selector,
      "resolution" to R.raw.zl_resolution, "reveal" to R.raw.zl_reveal, "detent" to R.raw.zl_detent, "shift" to R.raw.zl_shift,
    )
    val BLUETOOTH = setOf(
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_HEARING_AID,
      26, 27, 30, // TYPE_BLE_HEADSET, TYPE_BLE_SPEAKER (API 31), TYPE_BLE_BROADCAST (API 33)
    )
  }
}
