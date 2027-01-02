package com.jay.zlink.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import androidx.health.services.client.HealthServices
import androidx.health.services.client.MeasureCallback
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.DeltaDataType

/**
 * Driver heart rate while the ZLink screen is open, via Wear Health Services (MeasureClient),
 * with the raw heart-rate sensor as a fallback. Sends to the phone at most every 2 s; the
 * phone stores it with the trip (biometrics table) next to speed, rpm, boost and G.
 */
class DriverBiometricsManager(context: Context, private val onBpm: (Int) -> Unit) {
    private val measure = HealthServices.getClient(context).measureClient
    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private var lastSent = 0L
    private var usingSensor = false
    private var on = false

    private val callback = object : MeasureCallback {
        override fun onAvailabilityChanged(dataType: DeltaDataType<*, *>, availability: Availability) = Unit
        override fun onDataReceived(data: DataPointContainer) {
            val bpm = data.getData(DataType.HEART_RATE_BPM).lastOrNull()?.value ?: return
            deliver(bpm.toInt())
        }
    }

    private val sensorListener = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) { e.values.firstOrNull()?.let { deliver(it.toInt()) } }
        override fun onAccuracyChanged(s: Sensor?, accuracy: Int) = Unit
    }

    fun start() {
        if (on) return
        on = true
        try {
            measure.registerMeasureCallback(DataType.HEART_RATE_BPM, callback)
        } catch (_: Exception) {
            sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)?.let {
                sm.registerListener(sensorListener, it, SensorManager.SENSOR_DELAY_NORMAL)
                usingSensor = true
            }
        }
    }

    fun stop() {
        if (!on) return
        on = false
        try { measure.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback) } catch (_: Exception) {}
        if (usingSensor) { sm.unregisterListener(sensorListener); usingSensor = false }
    }

    private fun deliver(bpm: Int) {
        if (bpm !in 31..229) return // 0 while the sensor locks on
        LiveState.heartRate.value = bpm
        val now = System.currentTimeMillis()
        if (now - lastSent >= 2000) { lastSent = now; onBpm(bpm) }
    }
}
