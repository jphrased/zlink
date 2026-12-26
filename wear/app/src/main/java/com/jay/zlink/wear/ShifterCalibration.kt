package com.jay.zlink.wear

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Parked 6MT shifter calibration, schema 2 (Watch Ultra cockpit spec). No Android in here: the JVM tests run it.
 *
 *  1. Parked, engine off, parking brake on. Hand on the knob in Neutral: a still hold is the reference pose.
 *  2. For each gear 1st..6th (Reverse optional): start in Neutral, tap GO, shift, then rest the hand on the knob.
 *     HoldCapture records the Neutral → gear movement (time, peak rotation rate) and then ~1.5 s of still wrist
 *     orientation. A hold the hand moved during, or one with no orientation data, fails with a reason to retry.
 *  3. The whole sequence runs twice. Pass 2 checks repeatability per gear; gears that land too close to each
 *     other compared with their own repeat noise are flagged as ambiguous and can be redone on their own.
 *  4. The profile is versioned (car + wrist + watch). The previous profile stays in use until a new one is
 *     complete. A single gear can be recalibrated later (version + 1); Reset clears it.
 *
 * While driving, ShifterClassifier names the gear a settled wrist pose matches, or Unknown when the evidence is
 * weak (far from every gear, two gears nearly as close, an ambiguous pair, or a gear that didn't repeat).
 * Gears are compared by wrist tilt (WristKinematicsCore.poseDeg), never by compass direction: the car turns.
 * That is a candidate shift event only: the gear shown and every shift cue come from the car.
 */
data class CalibPass(
    val q: FloatArray,
    val spreadDeg: Double,
    val gyroRms: Double,
    val throwMs: Long?,
    val peakGyro: Double,
    val travelDeg: Double,
    val at: Long,
    /** direction of the throw: rotation from the Neutral pose to this hold as an axis × angle vector (deg) in Neutral's frame */
    val dir: DoubleArray? = null,
)

/** Outcome of one capture: done with a pass, or failed with a reason the wizard shows (then Retry). */
sealed class CaptureResult {
    object Running : CaptureResult()
    data class Done(val pass: CalibPass) : CaptureResult()
    data class Failed(val reason: String, val message: String) : CaptureResult()
}

/**
 * What a capture saw, for the timeout reason on screen and the session log line (Jay 2026-12-20: verify whether
 * samples arrive, whether the stability timer keeps resetting, and whether the lock reaches the screen).
 */
data class CaptureStats(
    var events: Int = 0,
    var orientationEvents: Int = 0,
    var calmBreaks: Int = 0,
    var lastBreak: String? = null,
    var longestCalmMs: Long = 0,
    var holdRestarts: Int = 0,
    var accSum: Double = 0.0,
    var accPeak: Double = 0.0,
    var gyroPeak: Double = 0.0,
    var maxDriftDeg: Double = 0.0,
    var vibrationIgnored: Int = 0,
) {
    val accMean get() = if (events == 0) 0.0 else accSum / events
    fun line() = "events $events (orientation $orientationEvents), calm breaks $calmBreaks${lastBreak?.let { " (last: $it)" } ?: ""}, longest calm ${longestCalmMs} ms, " +
        "hold restarts $holdRestarts, accel mean ${"%.2f".format(accMean)} peak ${"%.2f".format(accPeak)} m/s², gyro peak ${"%.2f".format(gyroPeak)} rad/s, " +
        "wrist drift max ${"%.1f".format(maxDriftDeg)}°, vibration-only readings ignored $vibrationIgnored"
}

/**
 * One capture, fed with sensor samples (any order of gyro / linear-acceleration / rotation-vector events).
 * needsMove = a gear (expects a movement out of Neutral first); false = Neutral or the wheel (hold only).
 *
 * Stillness (Dec 20: the Neutral hold kept timing out with the engine idling). The old rule averaged the MAGNITUDE of
 * the linear acceleration; a magnitude is never negative, so a shaking knob never averages to zero: a steady hand on
 * an idling 6MT (≈37 Hz firing, aliased by the 50 Hz sensor) reads a mean |a| near 0.9 m/s², over the 0.6 calm limit,
 * forever. What the profile stores is the wrist ORIENTATION, so that decides: when the rotation vector shows the
 * wrist within 1.5° over the last 300 ms, acceleration/gyro buzz is vibration and is ignored. Without orientation data
 * the old magnitude rule still applies. A real movement still resets the hold: rotation above 0.8 rad/s held for
 * 40 ms, the wrist turning 5° away from where the hold began, or (only without orientation data) a hard jolt.
 *
 * Dec 25: with orientation data, acceleration decides nothing. This watch leaves gravity in its "linear" acceleration
 * (10-11 m/s² at rest), so the jolt rule failed all 18 holds of the drive after 40 ms each, wrist still.
 */
class HoldCapture(private val needsMove: Boolean, private val neutral: FloatArray?, private val startedAt: Long) {
    enum class Phase { WAIT_MOVE, MOVING, SETTLE, HOLD, DONE }
    var phase = if (needsMove) Phase.WAIT_MOVE else Phase.SETTLE; private set
    val stats = CaptureStats()
    private var moveStart = 0L
    private var peak = 0.0
    private var calmSince: Long? = null
    private var holdStart = 0L
    private var holdRef: FloatArray? = null
    /** wrist pose when a gear step began (in Neutral): turning away from it is the shift */
    private var restRef: FloatArray? = null
    private var throwMs: Long? = null
    private var restarts = 0
    private val qs = ArrayList<FloatArray>()
    private val gyros = ArrayList<Double>()
    private var gyroS = -1.0
    private var accS = -1.0
    private var gyroHighSince: Long? = null
    private var accHighSince: Long? = null
    /** recent orientations (time, q) for the steadiness window */
    private val recent = ArrayDeque<Pair<Long, FloatArray>>()
    /** 0..1 progress of the still hold (for the ring on screen) */
    var holdProgress = 0f; private set

    /** Wrist turned at most CALM_DRIFT_DEG over the last STEADY_WINDOW_MS (null = not enough orientation data). */
    private fun orientationSteady(t: Long): Boolean? {
        while (recent.isNotEmpty() && t - recent.first().first > STEADY_WINDOW_MS) recent.removeFirst()
        if (recent.size < 3 || recent.last().first - recent.first().first < STEADY_WINDOW_MS / 2) return null
        val ref = recent.first().second
        var max = 0.0
        for ((_, q) in recent) max = max(max, WristKinematicsCore.angleDeg(ref, q))
        return max <= CALM_DRIFT_DEG
    }

    fun feed(t: Long, gyro: Double, acc: Double, q: FloatArray?): CaptureResult {
        if (phase == Phase.DONE) return CaptureResult.Running
        stats.events++; stats.accSum += acc; stats.accPeak = max(stats.accPeak, acc); stats.gyroPeak = max(stats.gyroPeak, gyro)
        if (q != null) { stats.orientationEvents++; recent.addLast(t to q.copyOf()) }
        if (t - startedAt > TIMEOUT_MS) {
            val neverMoved = phase == Phase.WAIT_MOVE // a movement was seen but never settled: that's a steadiness timeout
            phase = Phase.DONE
            return if (neverMoved) CaptureResult.Failed("noMove", "No movement out of Neutral seen. Start in Neutral, tap GO, then shift.")
            else CaptureResult.Failed("timeout", timeoutMessage())
        }
        gyroS = if (gyroS < 0) gyro else gyroS + (gyro - gyroS) * SMOOTH
        accS = if (accS < 0) acc else accS + (acc - accS) * SMOOTH
        gyroHighSince = if (gyro > MOVE_GYRO) (gyroHighSince ?: t) else null
        val steady = orientationSteady(t)
        val seesPose = steady != null
        accHighSince = if (acc > JOLT_ACC && !seesPose) (accHighSince ?: t) else null
        val magnitudeCalm = gyroS < CALM_GYRO && accS < CALM_ACC
        val calm = when (steady) {
            true -> gyroS < CALM_GYRO_STEADY // orientation proves the wrist is still: buzz is vibration
            false -> false
            null -> magnitudeCalm // no orientation data yet: the magnitude rule
        }
        if (calm && !magnitudeCalm) stats.vibrationIgnored++
        // the WAIT_MOVE trigger stays instant on the raw reading (a gear throw is 2-6 rad/s)
        if (phase == Phase.WAIT_MOVE && q != null && restRef == null) restRef = q.copyOf()
        val left = q != null && restRef?.let { WristKinematicsCore.angleDeg(it, q) > MOVE_DRIFT_DEG } == true
        val moving = gyro > MOVE_GYRO || left || (acc > MOVE_ACC && restRef == null && t - startedAt > STEADY_WINDOW_MS) // no orientation by now: go by the acceleration
        // during the hold: a SUSTAINED movement (not a vibration spike), or the wrist turning away from the hold pose
        val drift = if (phase == Phase.HOLD && q != null && holdRef != null) WristKinematicsCore.angleDeg(holdRef!!, q) else 0.0
        if (phase == Phase.HOLD) stats.maxDriftDeg = max(stats.maxDriftDeg, drift)
        val sustainedMove = (gyroHighSince?.let { t - it >= SUSTAIN_MS } ?: false) || (accHighSince?.let { t - it >= SUSTAIN_MS } ?: false) || drift > MOVE_DRIFT_DEG
        when (phase) {
            Phase.WAIT_MOVE -> if (moving) { phase = Phase.MOVING; moveStart = t; peak = gyro; calmSince = null }
            Phase.MOVING -> {
                peak = max(peak, gyro)
                if (calm) {
                    val cs = calmSince ?: t.also { calmSince = it }
                    if (t - cs >= SETTLE_MS) { if (throwMs == null) throwMs = cs - moveStart; startHold(t, q) }
                } else breakCalm(t, steady)
            }
            Phase.SETTLE -> if (calm) {
                val cs = calmSince ?: t.also { calmSince = it }
                if (t - cs >= SETTLE_MS) startHold(t, q)
            } else breakCalm(t, steady)
            Phase.HOLD -> {
                if (q != null && holdRef == null) holdRef = q.copyOf()
                if (sustainedMove) {
                    // the hand moved: the lever often settles a moment after the shift, so restart once, then fail
                    restarts++; stats.holdRestarts++
                    stats.lastBreak = if (drift > MOVE_DRIFT_DEG) "wrist turned ${"%.1f".format(drift)}°" else "movement ${"%.2f".format(gyro)} rad/s"
                    if (restarts > MAX_RESTARTS) { phase = Phase.DONE; return CaptureResult.Failed("moved", "You moved during the hold. Retry and keep your hand still on the knob.") }
                    phase = if (needsMove) Phase.MOVING else Phase.SETTLE; calmSince = null; holdProgress = 0f; holdRef = null
                    return CaptureResult.Running
                }
                stats.longestCalmMs = max(stats.longestCalmMs, t - holdStart)
                if (q != null) qs.add(q.copyOf())
                gyros.add(gyroS)
                holdProgress = ((t - holdStart).toFloat() / HOLD_MS).coerceIn(0f, 1f)
                if (t - holdStart >= HOLD_MS) { phase = Phase.DONE; return finishHold(t) }
            }
            Phase.DONE -> Unit
        }
        return CaptureResult.Running
    }

    private fun breakCalm(t: Long, steady: Boolean?) {
        calmSince?.let { cs ->
            stats.longestCalmMs = max(stats.longestCalmMs, t - cs)
            stats.calmBreaks++
            stats.lastBreak = when {
                steady == false -> "wrist moving (> ${CALM_DRIFT_DEG}° in ${STEADY_WINDOW_MS} ms)"
                gyroS >= CALM_GYRO -> "rotation ${"%.2f".format(gyroS)} rad/s"
                else -> "shake ${"%.2f".format(accS)} m/s² with no orientation data"
            }
        }
        calmSince = null
    }

    /** Plain reason, from what the capture actually saw. */
    fun timeoutMessage(): String = when {
        stats.events == 0 -> "The watch's motion sensors sent nothing. Retry; if it keeps happening, restart the watch."
        stats.orientationEvents == 0 -> "No orientation data from the watch (only raw motion), so it couldn't judge a steady hold. Retry; if it keeps happening, restart the watch."
        stats.holdRestarts > 0 -> "The hold kept restarting: ${stats.lastBreak ?: "movement"}. Rest your hand on the knob and keep it steady."
        stats.calmBreaks > 0 -> "Never steady long enough (${stats.calmBreaks} restarts, last: ${stats.lastBreak}). Rest your hand on the knob and keep still."
        else -> "Couldn't get a steady hold. Rest your hand on the knob and keep still."
    }

    private fun startHold(t: Long, q: FloatArray?) { phase = Phase.HOLD; holdStart = t; qs.clear(); gyros.clear(); holdProgress = 0f; holdRef = q?.copyOf() ?: recent.lastOrNull()?.second }

    private fun finishHold(t: Long): CaptureResult {
        val mean = WristKinematicsCore.averageQuaternion(qs)
            ?: return CaptureResult.Failed("noOrientation", "The watch gave no orientation data. Retry; if it keeps failing, restart the watch.")
        val spread = WristKinematicsCore.holdSpreadDeg(qs, mean)
        val rms = if (gyros.isEmpty()) 0.0 else sqrt(gyros.sumOf { it * it } / gyros.size)
        // the gyro limit only applies when the orientation itself wandered (a steady pose with buzz is vibration)
        if (spread > HOLD_MAX_SPREAD_DEG || (rms > HOLD_MAX_GYRO_RMS && spread > CALM_DRIFT_DEG * 2)) return CaptureResult.Failed("moved", "Hand moved during the hold (${spread.roundToInt()}°). Retry and keep still.")
        val travel = neutral?.let { WristKinematicsCore.angleDeg(it, mean) } ?: 0.0
        return CaptureResult.Done(CalibPass(mean, round1(spread), round2(rms), throwMs, round2(peak), round1(travel), t, neutral?.let { ShifterCalibration.throwVector(it, mean) }))
    }

    companion object {
        /** EMA weight per sensor event (~150 events/s across the three sensors) */
        const val SMOOTH = 0.25
        const val TIMEOUT_MS = 12_000L
        const val HOLD_MS = 1_500L
        const val SETTLE_MS = 150L
        const val MAX_RESTARTS = 1
        const val MOVE_GYRO = 0.8
        const val MOVE_ACC = 1.2
        const val CALM_GYRO = 0.35
        const val CALM_ACC = 0.6
        /** with the orientation steady, rotation-rate buzz up to this is vibration, not the hand */
        const val CALM_GYRO_STEADY = 0.8
        const val STEADY_WINDOW_MS = 300L
        const val CALM_DRIFT_DEG = 1.5
        const val MOVE_DRIFT_DEG = 5.0
        const val SUSTAIN_MS = 40L
        const val JOLT_ACC = 3.0
        const val HOLD_MAX_SPREAD_DEG = WristKinematicsCore.HOLD_MAX_SPREAD_DEG
        const val HOLD_MAX_GYRO_RMS = 0.3
    }
}

/**
 * A capture is only judged when sensor samples arrive (HoldCapture.feed). If the sensors go quiet (not registered,
 * paused by the system) nothing would ever fail: the view model asks this once a second and fails the step instead.
 */
object CaptureWatchdog {
    const val QUIET_MS = 3_000L
    fun check(startedAt: Long, lastSampleAt: Long?, now: Long): CaptureResult.Failed? {
        val since = lastSampleAt ?: startedAt
        return if (now - since > QUIET_MS) CaptureResult.Failed("noSamples", "The watch's motion sensors stopped sending data${if (lastSampleAt == null) " (none arrived)" else ""}. Retry; if it keeps happening, restart the watch.") else null
    }
}

/** One step of the wizard: what to capture and in which pass. */
data class CalibStep(val key: String, val pass: Int) {
    val needsMove get() = key != "N" && key != "WHEEL"
    val label get() = when (key) { "N" -> "NEUTRAL"; "R" -> "REVERSE"; "WHEEL" -> "HAND ON WHEEL"; else -> ShiftLightCore.ordinal(key.toInt()) }
}

object CalibrationPlan {
    val GEARS = listOf("1", "2", "3", "4", "5", "6")

    /** Neutral, 1st..6th (and Reverse) twice; the wheel once at the end if wanted. */
    fun full(reverse: Boolean, wheel: Boolean): List<CalibStep> {
        val keys = listOf("N") + GEARS + (if (reverse) listOf("R") else emptyList())
        return keys.map { CalibStep(it, 1) } + keys.map { CalibStep(it, 2) } + (if (wheel) listOf(CalibStep("WHEEL", 1)) else emptyList())
    }

    /** Redo only some gears (ambiguous / not repeatable, or a single gear from Review): both passes each. */
    fun redo(keys: List<String>): List<CalibStep> = keys.map { CalibStep(it, 1) } + keys.map { CalibStep(it, 2) }
}

data class GearModel(val mean: FloatArray, val passes: List<CalibPass>, val repeatDeg: Double, val sigmaDeg: Double, val status: String)

data class ShifterProfile(
    val version: Int,
    val car: String,
    val wrist: String,
    val watch: String,
    val createdAt: Long,
    val updatedAt: Long,
    val neutral: GearModel,
    val gears: Map<String, GearModel>,
    val wheel: FloatArray?,
    val ambiguous: List<Pair<String, String>>,
    val confidence: Int,
) {
    /** N, 1–6, R, WHEEL → mean orientation, for the throw / dwell / shifter-rest logic in WristKinematicsCore. */
    fun gates(): Map<String, FloatArray> = buildMap {
        put("N", neutral.mean)
        gears.forEach { (k, g) -> put(k, g.mean) }
        wheel?.let { put("WHEEL", it) }
    }

    fun toJson(): JSONObject = JSONObject()
        .put("schema", SCHEMA).put("version", version).put("car", car).put("wrist", wrist).put("watch", watch)
        .put("createdAt", createdAt).put("updatedAt", updatedAt)
        .put("neutral", gearJson(neutral))
        .put("gears", JSONObject().apply { gears.toSortedMap().forEach { (k, g) -> put(k, gearJson(g)) } })
        .put("wheel", wheel?.let { qJson(it) } ?: JSONObject.NULL)
        .put("ambiguous", JSONArray().apply { ambiguous.forEach { (a, b) -> put(JSONArray().put(a).put(b)) } })
        .put("confidence", confidence)

    companion object {
        const val SCHEMA = 2
        const val CAR = "2025 Nissan Z Performance 6MT"

        private fun qJson(q: FloatArray) = JSONArray().apply { q.forEach { put(round5(it.toDouble())) } }
        private fun gearJson(g: GearModel) = JSONObject().put("mean", qJson(g.mean)).put("repeatDeg", g.repeatDeg).put("sigmaDeg", g.sigmaDeg).put("status", g.status)
            .put("passes", JSONArray().apply {
                g.passes.forEach { p ->
                    put(JSONObject().put("q", qJson(p.q)).put("spreadDeg", p.spreadDeg).put("gyroRms", p.gyroRms).put("throwMs", p.throwMs ?: JSONObject.NULL)
                        .put("peakGyro", p.peakGyro).put("travelDeg", p.travelDeg).put("at", p.at)
                        .put("dir", p.dir?.let { d -> JSONArray().apply { d.forEach { put(round1(it)) } } } ?: JSONObject.NULL))
                }
            })

        private fun q(a: JSONArray) = FloatArray(4) { a.getDouble(it).toFloat() }
        private fun gear(o: JSONObject): GearModel {
            val ps = o.getJSONArray("passes")
            val passes = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                CalibPass(q(p.getJSONArray("q")), p.getDouble("spreadDeg"), p.optDouble("gyroRms", 0.0), if (p.isNull("throwMs")) null else p.getLong("throwMs"),
                    p.optDouble("peakGyro", 0.0), p.optDouble("travelDeg", 0.0), p.optLong("at", 0L),
                    if (!p.has("dir") || p.isNull("dir")) null else p.getJSONArray("dir").let { a -> DoubleArray(3) { a.getDouble(it) } })
            }
            return GearModel(q(o.getJSONArray("mean")), passes, o.getDouble("repeatDeg"), o.getDouble("sigmaDeg"), o.getString("status"))
        }

        /** null when missing, not schema 2, or broken (the caller then falls back to the older gate save). */
        fun fromJson(s: String?): ShifterProfile? {
            if (s.isNullOrEmpty()) return null
            return try {
                val o = JSONObject(s)
                if (o.optInt("schema") != SCHEMA) return null
                val g = o.getJSONObject("gears")
                val gears = g.keys().asSequence().associateWith { gear(g.getJSONObject(it)) }
                if (!CalibrationPlan.GEARS.all { it in gears }) return null
                val amb = o.getJSONArray("ambiguous")
                ShifterProfile(
                    o.getInt("version"), o.optString("car", CAR), o.optString("wrist", "right"), o.optString("watch", ""),
                    o.getLong("createdAt"), o.getLong("updatedAt"), gear(o.getJSONObject("neutral")), gears,
                    if (o.isNull("wheel")) null else q(o.getJSONArray("wheel")),
                    (0 until amb.length()).map { val p = amb.getJSONArray(it); p.getString(0) to p.getString(1) },
                    o.optInt("confidence", 0),
                )
            } catch (_: Exception) { null }
        }
    }
}

/** What's wrong with a draft (shown on Review, with Redo for the gears named). */
sealed class CalibIssue(val gears: List<String>, val text: String) {
    class Missing(g: String) : CalibIssue(listOf(g), "${name(g)}: not captured yet")
    class NotRepeatable(g: String, val deg: Double) : CalibIssue(listOf(g), "${name(g)}: pass 1 and 2 differ by ${deg.roundToInt()}°")
    class Ambiguous(val a: String, val b: String, val deg: Double) : CalibIssue(listOf(a, b), "${name(a)} and ${name(b)} look alike (${"%.1f".format(deg)}° apart)")
    companion object { fun name(k: String) = when (k) { "N" -> "Neutral"; "R" -> "Reverse"; "WHEEL" -> "Wheel"; else -> ShiftLightCore.ordinal(k.toInt()).let { it.take(1) + it.drop(1).lowercase() } } }
}

data class CalibEvaluation(val profile: ShifterProfile?, val issues: List<CalibIssue>)

object ShifterCalibration {
    /** pass 1 vs pass 2 further apart than this: the gear didn't repeat (grip or pose changed) */
    const val REPEAT_MAX_DEG = 6.0
    const val MIN_SIGMA_DEG = 1.5
    /** two gears closer than max(AMBIG_MIN_DEG, AMBIG_K × (σa + σb)) can't be told apart */
    const val AMBIG_MIN_DEG = 4.0
    const val AMBIG_K = 2.0

    /**
     * Builds the profile from the captures (key → passes). base = the saved profile when only some gears were
     * redone: its other gears are kept. Returns the profile when every required step has its passes (issues may
     * still list ambiguous / not repeatable gears: the classifier says Unknown for those) or null if incomplete.
     */
    fun evaluate(draft: Map<String, List<CalibPass>>, base: ShifterProfile?, watch: String, now: Long): CalibEvaluation {
        val issues = ArrayList<CalibIssue>()
        fun model(k: String): GearModel? {
            val ps = draft[k]?.takeIf { it.isNotEmpty() } ?: return (if (k == "N") base?.neutral else base?.gears?.get(k))
            if (ps.size < 2) return GearModel(ps[0].q, ps, 0.0, MIN_SIGMA_DEG * 2, "onePass")
            val rep = WristKinematicsCore.poseDeg(ps[0].q, ps[1].q)
            return GearModel(meanQuat(ps.map { it.q }), ps.take(2), round1(rep), round1(max(MIN_SIGMA_DEG, rep / 2)), if (rep > REPEAT_MAX_DEG) "notRepeatable" else "ok")
        }
        val neutral = model("N")
        if (neutral == null) issues += CalibIssue.Missing("N")
        val gears = LinkedHashMap<String, GearModel>()
        for (k in CalibrationPlan.GEARS + "R") {
            val m = model(k)
            if (m == null) { if (k != "R") issues += CalibIssue.Missing(k); continue }
            gears[k] = m
        }
        (listOf("N") + gears.keys).forEach { k ->
            val m = if (k == "N") neutral else gears[k]
            if (m != null && m.status == "notRepeatable") issues += CalibIssue.NotRepeatable(k, m.repeatDeg)
            if (m != null && m.status == "onePass") issues += CalibIssue.Missing(k)
        }
        val amb = ambiguousPairs(gears)
        amb.forEach { (a, b, d) -> issues += CalibIssue.Ambiguous(a, b, d) }
        if (neutral == null || CalibrationPlan.GEARS.any { gears[it] == null || gears[it]!!.status == "onePass" }) return CalibEvaluation(null, issues)
        if (gears["R"]?.status == "onePass") gears.remove("R")
        val wheel = draft["WHEEL"]?.firstOrNull()?.q ?: base?.wheel
        val profile = ShifterProfile(
            version = (base?.version ?: 0) + 1, car = ShifterProfile.CAR, wrist = "right", watch = watch,
            createdAt = base?.createdAt ?: now, updatedAt = now, neutral = neutral, gears = gears, wheel = wheel,
            ambiguous = amb.map { it.first to it.second }, confidence = confidence(gears),
        )
        return CalibEvaluation(profile, issues)
    }

    private fun need(a: GearModel, b: GearModel) = max(AMBIG_MIN_DEG, AMBIG_K * (a.sigmaDeg + b.sigmaDeg))

    fun ambiguousPairs(gears: Map<String, GearModel>): List<Triple<String, String, Double>> {
        val keys = gears.keys.sortedWith(compareBy { if (it == "R") 0 else it.toInt() })
        val out = ArrayList<Triple<String, String, Double>>()
        for (i in keys.indices) for (j in i + 1 until keys.size) {
            val a = gears.getValue(keys[i]); val b = gears.getValue(keys[j])
            val d = WristKinematicsCore.poseDeg(a.mean, b.mean)
            if (d < need(a, b)) out += Triple(keys[i], keys[j], round1(d))
        }
        return out
    }

    /** 0–100: the worst gear pair's separation over what it needs (0 = at least one pair can't be told apart). */
    fun confidence(gears: Map<String, GearModel>): Int {
        val ks = gears.keys.toList()
        var worst = Double.MAX_VALUE
        for (i in ks.indices) for (j in i + 1 until ks.size) {
            val a = gears.getValue(ks[i]); val b = gears.getValue(ks[j])
            worst = min(worst, WristKinematicsCore.poseDeg(a.mean, b.mean) / need(a, b))
        }
        if (worst == Double.MAX_VALUE) return 0
        return (((worst - 1.0) / 1.5).coerceIn(0.0, 1.0) * 100).roundToInt()
    }

    /** Neutral → hold rotation, expressed in Neutral's frame as axis × angle (degrees): which way the wrist turned. */
    fun throwVector(n: FloatArray, g: FloatArray): DoubleArray {
        // r = conj(n) * g
        val w = (n[0] * g[0] + n[1] * g[1] + n[2] * g[2] + n[3] * g[3]).toDouble()
        val x = (n[0] * g[1] - n[1] * g[0] - n[2] * g[3] + n[3] * g[2]).toDouble()
        val y = (n[0] * g[2] + n[1] * g[3] - n[2] * g[0] - n[3] * g[1]).toDouble()
        val z = (n[0] * g[3] - n[1] * g[2] + n[2] * g[1] - n[3] * g[0]).toDouble()
        val sgn = if (w < 0) -1.0 else 1.0
        val vn = sqrt(x * x + y * y + z * z)
        if (vn < 1e-9) return doubleArrayOf(0.0, 0.0, 0.0)
        val ang = Math.toDegrees(2 * Math.atan2(vn, abs(w)))
        return doubleArrayOf(sgn * x / vn * ang, sgn * y / vn * ang, sgn * z / vn * ang)
    }

    /** Sign-aligned average of a few quaternions (q and -q are the same rotation). */
    fun meanQuat(qs: List<FloatArray>): FloatArray {
        val ref = qs[0]
        val sum = DoubleArray(4)
        for (q in qs) { val s = if (WristKinematicsCore.dot(q, ref) < 0) -1.0 else 1.0; for (i in 0..3) sum[i] += q[i] * s }
        val n = sqrt(sum.sumOf { it * it })
        return FloatArray(4) { (sum[it] / n).toFloat() }
    }
}

/** A settled wrist pose → gear candidate, or Unknown (gear null) with the reason. */
data class GearCandidate(val gear: String?, val distDeg: Double, val marginDeg: Double, val confidence: Int, val reason: String)

object ShifterClassifier {
    const val MIN_RADIUS_DEG = 8.0
    const val MAX_RADIUS_DEG = 20.0
    const val MIN_MARGIN_DEG = 3.0

    fun radius(g: GearModel) = (4 * g.sigmaDeg + 6).coerceIn(MIN_RADIUS_DEG, MAX_RADIUS_DEG)

    fun classify(p: ShifterProfile?, q: FloatArray): GearCandidate {
        if (p == null || p.gears.isEmpty()) return GearCandidate(null, 0.0, 0.0, 0, "noProfile")
        val d = p.gears.map { (k, g) -> Triple(k, g, WristKinematicsCore.poseDeg(g.mean, q)) }.sortedBy { it.third }
        val (bk, bg, bd) = d[0]
        val second = d.getOrNull(1)
        val margin = second?.let { it.third - bd } ?: 180.0
        val r = radius(bg)
        val minMargin = max(MIN_MARGIN_DEG, 2 * bg.sigmaDeg)
        fun unknown(why: String) = GearCandidate(null, round1(bd), round1(margin), 0, why)
        if (bd > r) return unknown("far") // hand not at any gear: steering, reaching, resting elsewhere
        if (bg.status != "ok") return unknown("weakGear")
        if (margin < minMargin) return unknown("close")
        if (second != null && p.ambiguous.any { (a, b) -> (a == bk && b == second.first) || (a == second.first && b == bk) }) return unknown("ambiguous")
        val conf = (100 * (1 - bd / r).coerceIn(0.0, 1.0) * min(1.0, margin / (2 * minMargin))).roundToInt()
        return GearCandidate(bk, round1(bd), round1(margin), conf, "ok")
    }
}

internal fun round1(x: Double) = Math.round(x * 10) / 10.0
internal fun round2(x: Double) = Math.round(x * 100) / 100.0
internal fun round5(x: Double) = Math.round(x * 100000) / 100000.0

/** One line of the calibration review: how a gear did and what it might be confused with. */
data class CalibRow(val key: String, val status: String, val repeatDeg: Double?, val nearest: String?, val sepDeg: Double?, val throwMs: Long?) {
    val reliable get() = status == "ok"
}

object CalibReview {
    /** Rows for N, 1–6, R: status ok / notRepeatable / ambiguous / onePass, nearest other gear and how far. */
    fun rows(p: ShifterProfile): List<CalibRow> {
        val amb = p.ambiguous.flatMap { listOf(it.first, it.second) }.toSet()
        val out = ArrayList<CalibRow>()
        out += CalibRow("N", p.neutral.status, p.neutral.repeatDeg, null, null, null)
        val keys = p.gears.keys.sortedWith(compareBy { if (it == "R") 9 else it.toInt() })
        for (k in keys) {
            val g = p.gears.getValue(k)
            val near = keys.filter { it != k }.map { it to WristKinematicsCore.poseDeg(g.mean, p.gears.getValue(it).mean) }.minByOrNull { it.second }
            val status = if (g.status == "ok" && k in amb) "ambiguous" else g.status
            out += CalibRow(k, status, g.repeatDeg, near?.first, near?.second?.let { round1(it) }, g.passes.mapNotNull { it.throwMs }.takeIf { it.isNotEmpty() }?.average()?.toLong())
        }
        return out
    }

    /** Gears (1–6, R) are the gates; Neutral is the reference and the wheel pose is not a gate. */
    fun isGate(key: String) = key != "N" && key != "WHEEL"

    /**
     * "X / Y GATES RELIABLE": Y counts the gates tested in this review (all of them after a full calibration, only
     * the redone ones after Redo Flagged or a single-gear redo), X how many of those came out reliable.
     */
    fun score(rows: List<CalibRow>, tested: Set<String>): Pair<Int, Int> {
        val t = rows.filter { isGate(it.key) && it.key in tested }
        return t.count { it.reliable } to t.size
    }
    fun scoreText(score: Pair<Int, Int>) = "${score.first} / ${score.second} GATES RELIABLE"

    private fun gearName(k: String) = when (k) { "N" -> "NEUTRAL"; "R" -> "REVERSE"; "WHEEL" -> "WHEEL"; else -> ShiftLightCore.ordinal(k.toInt()) }

    /** Plain-language flag under a gate ("3RD · TOO SIMILAR TO 4TH", "5TH · TRY AGAIN"); null when it is reliable. */
    fun plain(r: CalibRow): String? = when (r.status) {
        "ok" -> null
        "ambiguous" -> "${gearName(r.key)} · TOO SIMILAR TO ${r.nearest?.let { gearName(it) } ?: "ANOTHER GEAR"}"
        else -> "${gearName(r.key)} · TRY AGAIN"
    }

    /** Angle and timing, shown only when the row is tapped. */
    fun details(r: CalibRow): String = buildString {
        r.repeatDeg?.let { append("pass 1 vs 2: ${"%.1f".format(it)}°") }
        if (r.nearest != null && r.sepDeg != null) { if (isNotEmpty()) append(" · "); append("${gearName(r.nearest)} ${"%.1f".format(r.sepDeg)}° away") }
        r.throwMs?.let { if (isNotEmpty()) append(" · "); append("throw ${it} ms") }
        if (isEmpty()) append("no detail recorded")
    }

    /** "Reliable: 1st 2nd 5th 6th · Unknown between 3rd and 4th" for the summary line and the black box. */
    fun summary(p: ShifterProfile): String {
        val rows = rows(p).filter { it.key != "N" }
        val ok = rows.filter { it.reliable }.joinToString(" ") { CalibIssue.name(it.key) }
        val weak = rows.filter { !it.reliable }.joinToString(", ") { "${CalibIssue.name(it.key)} (${it.status})" }
        return "v${p.version} · reliable: ${ok.ifEmpty { "none" }}" + (if (weak.isNotEmpty()) " · Unknown for: $weak" else "")
    }
}
