package com.jay.zlink.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.sqrt

/**
 * Right-wrist (shift hand) kinematics at 50 Hz: linear acceleration, gyroscope, rotation vector.
 *
 *  - Shift throw: calm → hand moves (gyro > 1.5 rad/s or accel > 2.5 m/s²) → calm again.
 *    Throw time = onset to settle (120–1500 ms). Smoothness 0–100 from the peak jerk (dA/dt):
 *    a clean gate entry stays under ~60 m/s³, a notchy or forced one spikes past 400.
 *    With a calibrated gate, a throw only counts if the hand ends near one of the gear positions.
 *  - Shifter rest: hand held in the shifter zone (within 20° of a calibrated gear position)
 *    for > 10 s above 25 mph with no throw → gentle double nudge (30 s cooldown).
 *  - Gate calibration: average orientation (quaternion) held 1.5 s at N, 1–6, R and the wheel (hold must be still).
 *
 * Which gear you're in comes from OBD-II rpm/speed when connected (ground truth); this engine
 * measures how the hand got there.
 */
class RightWristKinematicsEngine(
    private val context: Context,
    onShift: (t: Long, ms: Long, smooth: Int) -> Unit,
    onRest: (t: Long) -> Unit,
) : SensorEventListener {
    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager

    /** Road speed from the phone frame or the watch GPS (km/h). */
    var speedKmh: () -> Double = { 0.0 }

    /** All the logic (thresholds, throw timing, smoothness, gate check, shifter rest) lives in the pure core. */
    private val core = WristKinematicsCore({ GateCalibration.gates() }, { speedKmh() }, onShift, onRest)
    val quat: FloatArray get() = core.quat
    private val q = FloatArray(4)

    // calibration capture
    private var capture: MutableList<FloatArray>? = null

    fun start() {
        val us = 20_000 // 50 Hz
        sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)?.let { sm.registerListener(this, it, us) }
        sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { sm.registerListener(this, it, us) }
        sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)?.let { sm.registerListener(this, it, us) }
    }

    fun stop() = sm.unregisterListener(this)

    override fun onAccuracyChanged(s: Sensor?, a: Int) = Unit

    override fun onSensorChanged(e: SensorEvent) {
        val t = System.currentTimeMillis()
        val v = e.values
        when (e.sensor.type) {
            Sensor.TYPE_LINEAR_ACCELERATION -> core.accel(t, sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]))
            Sensor.TYPE_GYROSCOPE -> core.gyro(sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]))
            Sensor.TYPE_ROTATION_VECTOR -> {
                SensorManager.getQuaternionFromVector(q, v)
                core.orientation(q)
                capture?.add(q.copyOf())
            }
        }
    }

    /** Shifter / wheel / other ms since the last call (then reset). */
    fun takeDwell(): LongArray = core.takeDwell()

    // ---- calibration capture (driven by the UI) ----
    fun beginCapture() { capture = mutableListOf() }
    fun endCapture(): FloatArray? = endCaptureHold()?.let { WristKinematicsCore.averageQuaternion(it) }
    /** The raw orientations of the hold (for the stillness check), or null. */
    fun endCaptureHold(): List<FloatArray>? {
        val c = capture ?: return null
        capture = null
        return c
    }

    companion object {
        fun dot(a: FloatArray, b: FloatArray) = WristKinematicsCore.dot(a, b)
        fun angleDeg(a: FloatArray, b: FloatArray): Double = WristKinematicsCore.angleDeg(a, b)
    }
}

/** Stored gate positions: N, 1–6, R, WHEEL → quaternion (w, x, y, z). Older saves without N still work. */
object GateCalibration {
    /** Parked walk-through of the 6MT H-pattern (Neutral first, Reverse last), then the hand on the wheel. */
    val STEPS = WristKinematicsCore.CALIB_STEPS
    private var cache: Map<String, FloatArray>? = null

    fun gates(): Map<String, FloatArray> {
        cache?.let { return it }
        val raw = WatchPrefs.gateJson() ?: return emptyMap<String, FloatArray>().also { cache = it }
        val o = try { JSONObject(raw) } catch (_: Exception) { return emptyMap() }
        val m = HashMap<String, FloatArray>()
        o.keys().forEach { k -> val a = o.getJSONArray(k); m[k] = FloatArray(4) { a.getDouble(it).toFloat() } }
        cache = m
        return m
    }

    fun save(m: Map<String, FloatArray>) {
        val o = JSONObject()
        m.forEach { (k, q) -> o.put(k, JSONArray(q.map { it.toDouble() })) }
        WatchPrefs.setGateJson(o.toString())
        cache = m
    }

    fun clear() { WatchPrefs.setGateJson(null); cache = emptyMap() }
}
