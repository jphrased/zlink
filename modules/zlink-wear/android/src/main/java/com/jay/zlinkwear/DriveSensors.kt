package com.jay.zlinkwear

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.altitude.AltitudeConverter
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority

/**
 * GPS and G-sensor for a drive, independent of what is on screen.
 *
 * expo-location and expo-sensors unsubscribe by themselves as soon as the app leaves the screen, and re-subscribing from
 * JS doesn't help (Dec 24 drive: Maps or Spotify in front = no map and no G for 15-39 s at a time). Android itself
 * allows both while the "Recording drive" foreground service (type location) runs, so ZLink listens directly.
 *
 * Callbacks run on their own thread, never the UI thread.
 */
class DriveSensors(context: Context) {
  private val app = context.applicationContext
  private var thread: HandlerThread? = null
  private var motion: SensorEventListener? = null
  private var location: LocationCallback? = null
  private var fused: FusedLocationProviderClient? = null

  private fun handler(): Handler {
    val t = thread ?: HandlerThread("zlink-sensors").also { it.start(); thread = it }
    return Handler(t.looper)
  }
  private fun releaseThread() {
    if (motion == null && location == null) { thread?.quitSafely(); thread = null }
  }

  /**
   * One event per linear-acceleration reading (~100 Hz), phone axes x / y / z:
   * [linear x, y, z (m/s²), gravity x, y, z (m/s², points up), rotation x, y, z (rad/s),
   * barometer (hPa, 0 = no reading or no barometer)].
   * false = this phone lacks one of the sensors.
   */
  @Synchronized fun startMotion(emit: (DoubleArray) -> Unit): Boolean {
    stopMotion()
    val sm = app.getSystemService(SensorManager::class.java) ?: return false
    val lin = sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION) ?: return false
    val grav = sm.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: return false
    val gyro = sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE) ?: return false
    val out = DoubleArray(10)
    val l = object : SensorEventListener {
      private var haveGravity = false
      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
      override fun onSensorChanged(e: SensorEvent) {
        if (e.sensor.type == Sensor.TYPE_PRESSURE) { out[9] = e.values[0].toDouble(); return }
        val at = when (e.sensor.type) {
          Sensor.TYPE_LINEAR_ACCELERATION -> 0
          Sensor.TYPE_GRAVITY -> { haveGravity = true; 3 }
          Sensor.TYPE_GYROSCOPE -> 6
          else -> return
        }
        for (i in 0..2) out[at + i] = e.values[i].toDouble()
        if (at == 0 && haveGravity) emit(out.copyOf())
      }
    }
    val h = handler()
    val ok = listOf(grav, gyro, lin).map { sm.registerListener(l, it, PERIOD_US, h) }.all { it }
    sm.getDefaultSensor(Sensor.TYPE_PRESSURE)?.let { sm.registerListener(l, it, PRESSURE_US, h) } // optional
    motion = l
    if (!ok) stopMotion()
    return ok
  }

  @Synchronized fun stopMotion() {
    motion?.let { app.getSystemService(SensorManager::class.java)?.unregisterListener(it) }
    motion = null
    releaseThread()
  }

  /** The caller has checked the location permission; a SecurityException comes back as false. */
  @SuppressLint("MissingPermission")
  @Synchronized fun startLocation(intervalMs: Long, emit: (Location, Altitude) -> Unit): Boolean {
    stopLocation()
    val client = LocationServices.getFusedLocationProviderClient(app)
    val heights = Heights()
    val cb = object : LocationCallback() {
      override fun onLocationResult(r: LocationResult) { r.lastLocation?.let { emit(it, heights.of(it)) } }
    }
    val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
      .setMinUpdateIntervalMillis(intervalMs)
      .build()
    return try {
      client.requestLocationUpdates(req, cb, handler().looper)
      fused = client
      location = cb
      true
    } catch (_: SecurityException) { releaseThread(); false }
  }

  @Synchronized fun stopLocation() {
    location?.let { fused?.removeLocationUpdates(it) }
    location = null
    fused = null
    releaseThread()
  }

  class Altitude(val metres: Double?, val seaLevel: Boolean)

  /**
   * GPS height is above a smooth model of the earth, not above the sea; the two can be tens of
   * metres apart. Android 14+ carries the map that converts it. The conversion reads files, which is fine on this thread.
   * One drive never mixes the two (the jump would count as a climb): nothing is reported until the conversion works, and
   * after MAX_TRIES failures the rest of the drive gets the plain GPS height, marked as such.
   */
  private inner class Heights {
    private var failed = 0
    private var works = false
    private val converter = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) AltitudeConverter() else null

    fun of(l: Location): Altitude {
      if (!l.hasAltitude()) return NO_ALTITUDE
      if (converter == null || (!works && failed >= MAX_TRIES)) return Altitude(l.altitude, false)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        try {
          if (!l.hasMslAltitude()) converter.addMslAltitudeToLocation(app, l)
          if (l.hasMslAltitude()) { works = true; return Altitude(l.mslAltitudeMeters, true) }
        } catch (_: java.io.IOException) {
        } catch (_: IllegalArgumentException) {
        }
      }
      failed++
      return NO_ALTITUDE
    }
  }

  fun stop() { stopMotion(); stopLocation() }

  private companion object {
    const val PERIOD_US = 10_000 // 100 Hz, under Android's 200 Hz permission limit
    const val PRESSURE_US = 200_000 // 5 a second
    const val MAX_TRIES = 10
    val NO_ALTITUDE = Altitude(null, false)
  }
}
