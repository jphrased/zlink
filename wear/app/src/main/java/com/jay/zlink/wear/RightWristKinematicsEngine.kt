package com.jay.zlink.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.min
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
 *  - Gate calibration: average orientation (quaternion) held 1.5 s at the wheel and at 1–6, R.
 *
 * Which gear you're in comes from OBD-II rpm/speed when connected (ground truth); this engine
 * measures how the hand got there.
 */
class RightWristKinematicsEngine(
    private val context: Context,
    private val onShift: (t: Long, ms: Long, smooth: Int) -> Unit,
    private val onRest: (t: Long) -> Unit,
) : SensorEventListener {
    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val acc = FloatArray(3)
    private var accMag = 0f
    private var prevAccMag = 0f
    private var prevAccT = 0L
    private var gyroMag = 0f
    val quat = FloatArray(4)
    private var haveQuat = false

    private var calmSince = 0L
    private var moving = false
    private var onset = 0L
    private var peakJerk = 0f
    private var lastThrowAt = 0L
    private var inZoneSince: Long? = null
    private var lastRestAt = 0L

    /** Road speed from the phone frame or the watch GPS (km/h). */
    var speedKmh: () -> Double = { 0.0 }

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
        when (e.sensor.type) {
            Sensor.TYPE_LINEAR_ACCELERATION -> {
                System.arraycopy(e.values, 0, acc, 0, 3)
                accMag = sqrt(acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2])
                if (prevAccT > 0 && t > prevAccT) {
                    val jerk = abs(accMag - prevAccMag) / ((t - prevAccT) / 1000f)
                    if (moving && jerk > peakJerk) peakJerk = jerk
                }
                prevAccMag = accMag; prevAccT = t
                step(t)
            }
            Sensor.TYPE_GYROSCOPE -> gyroMag = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
            Sensor.TYPE_ROTATION_VECTOR -> {
                SensorManager.getQuaternionFromVector(quat, e.values)
                haveQuat = true
                capture?.add(quat.copyOf())
            }
        }
    }

    private fun step(t: Long) {
        val calm = gyroMag < 0.6f && accMag < 1.0f
        val active = gyroMag > 1.5f || accMag > 2.5f
        if (!moving) {
            if (calm) { if (calmSince == 0L) calmSince = t } else if (!active) calmSince = 0L
            if (active && calmSince != 0L && t - calmSince > 300) { moving = true; onset = t; peakJerk = 0f }
        } else {
            if (calm) {
                if (calmSince == 0L) calmSince = t
                if (t - calmSince > 150) {
                    moving = false
                    val ms = calmSince - onset
                    if (ms in 120..1500 && endsInGate() && t - lastThrowAt > 800) {
                        lastThrowAt = t
                        val smooth = (100f * (1f - ((peakJerk - 60f) / 340f).coerceIn(0f, 1f))).toInt()
                        onShift(t, ms, smooth)
                    }
                }
            } else calmSince = 0L
            if (t - onset > 2500) moving = false // waving, not shifting
        }
        // shifter rest
        val gates = GateCalibration.gates()
        if (gates.isNotEmpty() && haveQuat && speedKmh() > 40 && !moving) {
            val near = gates.filterKeys { it != "WHEEL" }.values.any { angleDeg(it, quat) < 20 }
            if (near && t - lastThrowAt > 2000) {
                if (inZoneSince == null) inZoneSince = t
                if (t - inZoneSince!! > 10_000 && t - lastRestAt > 30_000) { lastRestAt = t; onRest(t) }
            } else inZoneSince = null
        } else inZoneSince = null
    }

    private fun endsInGate(): Boolean {
        val gates = GateCalibration.gates().filterKeys { it != "WHEEL" }
        if (gates.isEmpty() || !haveQuat) return true // not calibrated: every clean throw counts
        return gates.values.any { angleDeg(it, quat) < 25 }
    }

    // ---- calibration capture (driven by the UI) ----
    fun beginCapture() { capture = mutableListOf() }
    fun endCapture(): FloatArray? {
        val c = capture ?: return null
        capture = null
        if (c.size < 10) return null
        val ref = c[0]
        val sum = FloatArray(4)
        for (q in c) {
            val s = if (dot(q, ref) < 0) -1f else 1f // q and -q are the same rotation
            for (i in 0..3) sum[i] += q[i] * s
        }
        val n = sqrt(sum.fold(0f) { a, x -> a + x * x })
        return FloatArray(4) { sum[it] / n }
    }

    companion object {
        fun dot(a: FloatArray, b: FloatArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
        fun angleDeg(a: FloatArray, b: FloatArray): Double = Math.toDegrees(2 * acos(min(1.0, abs(dot(a, b).toDouble()))))
    }
}

/** Stored gate positions: WHEEL, 1–6, R → quaternion (w, x, y, z). */
object GateCalibration {
    val STEPS = listOf("WHEEL", "1", "2", "3", "4", "5", "6", "R")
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
