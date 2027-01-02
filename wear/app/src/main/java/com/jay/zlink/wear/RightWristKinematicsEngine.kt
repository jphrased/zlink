package com.jay.zlink.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import org.json.JSONObject
import kotlin.math.sqrt

/**
 * Right-wrist (shift hand) kinematics at 50 Hz: accelerometer, gyroscope, rotation vector.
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
    /** The car's own acceleration from the phone frame (m/s²). */
    var carAccel: () -> Double = { 0.0 }

    /** All the logic (thresholds, throw timing, smoothness, gate check, shifter rest) lives in the pure core. */
    private val core = WristKinematicsCore({ GateCalibration.gates() }, { speedKmh() }, onShift, onRest, { carAccel() })
    val quat: FloatArray get() = core.quat
    private val q = FloatArray(4)
    private var haveQ = false
    private val hand = HandAccel()
    private var startedAt = 0L
    private var checked = false
    private var loggedTurn = 0
    private var turnLogs = 0

    // calibration capture
    private var capture: MutableList<FloatArray>? = null
    /** Samples for the calibration wizard: time, gyro |ω| rad/s, hand acceleration (HandAccel) m/s², orientation (rotation events only). */
    var sampleSink: ((t: Long, gyro: Double, acc: Double, q: FloatArray?) -> Unit)? = null
    private var lastGyro = 0.0
    private var lastAcc = 0.0

    fun start() {
        val us = 20_000 // 50 Hz
        // the plain accelerometer; the watch's own "linear acceleration" is wrong on Jay's watch (HandAccel)
        (sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION))?.let { sm.registerListener(this, it, us) }
        sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { sm.registerListener(this, it, us) }
        sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)?.let { sm.registerListener(this, it, us) }
    }

    /** Hand movements that weren't counted as shifts since the last call, and why (null = none). */
    fun takeRejected(): String? = core.takeRejected()

    fun stop() = sm.unregisterListener(this)

    override fun onAccuracyChanged(s: Sensor?, a: Int) = Unit

    override fun onSensorChanged(e: SensorEvent) {
        val t = System.currentTimeMillis()
        val v = e.values
        when (e.sensor.type) {
            Sensor.TYPE_ACCELEROMETER, Sensor.TYPE_LINEAR_ACCELERATION -> {
                if (!haveQ) return // gravity can't be told from the hand until the orientation is in
                val plain = e.sensor.type == Sensor.TYPE_ACCELEROMETER
                if (plain) hand.feedRaw(t, v, q) else hand.feed(t, v, q)
                lastAcc = hand.mag.toDouble()
                core.accel(t, hand.mag, hand.sharp)
                // once per start, a moment in and with the wrist still: says in the drive log what this watch's sensor really gives
                if (startedAt == 0L) startedAt = t
                if (!checked && t - startedAt > 1_000 && lastGyro < 0.2) { checked = true; loggedTurn = hand.turn; SessionLog.add("sensors", if (plain) hand.line() else HandAccel.check(v, q)) }
                if (checked && hand.turn != loggedTurn && turnLogs < 3) { turnLogs++; loggedTurn = hand.turn; SessionLog.add("sensors", hand.line()) }
                sampleSink?.invoke(t, lastGyro, lastAcc, null)
            }
            Sensor.TYPE_GYROSCOPE -> { val m = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); lastGyro = m.toDouble(); core.gyro(m); sampleSink?.invoke(t, lastGyro, lastAcc, null) }
            Sensor.TYPE_ROTATION_VECTOR -> {
                SensorManager.getQuaternionFromVector(q, v)
                haveQ = true
                core.orientation(q)
                capture?.add(q.copyOf())
                sampleSink?.invoke(t, lastGyro, lastAcc, q.copyOf())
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

/**
 * Saved shifter calibration. Schema 2 (ShifterProfile: two passes, repeatability, ambiguity, version) wins; an
 * older single-pass gate save (N, 1–6, R, WHEEL → quaternion) still works until the next calibration.
 */
object GateCalibration {
    private var cache: Map<String, FloatArray>? = null
    private var profileCache: ShifterProfile? = null
    private var profileLoaded = false

    fun profile(): ShifterProfile? {
        if (!WatchPrefs.ready) return null // not loaded yet: don't remember that as "not calibrated"
        if (!profileLoaded) { profileCache = ShifterProfile.fromJson(WatchPrefs.shifterProfileJson()); profileLoaded = true }
        return profileCache
    }

    /** For the drive log: tells "never saved (or erased)" from "saved but not readable". */
    fun savedState(): String = when { !WatchPrefs.ready -> "settings not loaded"; WatchPrefs.shifterProfileJson() != null -> "saved profile can't be read"; WatchPrefs.gateJson() != null -> "older one-pass save"; else -> "nothing saved on this watch" }

    fun gates(): Map<String, FloatArray> {
        cache?.let { return it }
        if (!WatchPrefs.ready) return emptyMap()
        profile()?.let { p -> return p.gates().also { cache = it } }
        val raw = WatchPrefs.gateJson() ?: return emptyMap<String, FloatArray>().also { cache = it }
        val o = try { JSONObject(raw) } catch (_: Exception) { return emptyMap() }
        val m = HashMap<String, FloatArray>()
        o.keys().forEach { k -> val a = o.getJSONArray(k); m[k] = FloatArray(4) { a.getDouble(it).toFloat() } }
        cache = m
        return m
    }

    /** Commits a complete profile (only called once every step of a calibration is in). */
    fun save(p: ShifterProfile) {
        WatchPrefs.setShifterProfileJson(p.toJson().toString())
        WatchPrefs.setGateJson(null)
        profileCache = p; profileLoaded = true; cache = null
    }

    fun clear() { WatchPrefs.setShifterProfileJson(null); WatchPrefs.setGateJson(null); profileCache = null; profileLoaded = true; cache = emptyMap() }
}
