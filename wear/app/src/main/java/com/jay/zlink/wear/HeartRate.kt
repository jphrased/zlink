package com.jay.zlink.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager

/**
 * Live heart rate from the watch's optical sensor while the ZLink screen is open.
 * Sends at most once a second; the phone stamps it into the trip (biometrics table).
 */
class HeartRate(context: Context, private val onBpm: (Int) -> Unit) : SensorEventListener {
    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val sensor: Sensor? = sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)
    private var lastSent = 0L

    val available get() = sensor != null

    fun start() {
        sensor?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
    }

    fun stop() = sm.unregisterListener(this)

    override fun onSensorChanged(e: SensorEvent) {
        val bpm = e.values.firstOrNull()?.toInt() ?: return
        if (bpm !in 31..229) return // 0 while the sensor is still locking on
        LiveState.heartRate.value = bpm
        val now = System.currentTimeMillis()
        if (now - lastSent >= 1000) { lastSent = now; onBpm(bpm) }
    }

    override fun onAccuracyChanged(s: Sensor?, accuracy: Int) = Unit
}
