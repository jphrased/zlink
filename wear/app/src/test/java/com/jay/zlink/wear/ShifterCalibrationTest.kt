package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Parked 6MT shifter calibration (schema 2): capture quality, two passes, repeatability, ambiguity, Unknown,
 * the versioned profile and its JSON contract (fixtures/shifter-profile-v2.json, also parsed by Jest).
 */
class ShifterCalibrationTest {
    // ---- quaternion helpers: poses are rotations of a base wrist orientation ----
    private fun axis(x: Double, y: Double, z: Double, deg: Double): FloatArray {
        val n = sqrt(x * x + y * y + z * z); val h = Math.toRadians(deg) / 2; val s = sin(h) / n
        return floatArrayOf(cos(h).toFloat(), (x * s).toFloat(), (y * s).toFloat(), (z * s).toFloat())
    }
    private fun mul(a: FloatArray, b: FloatArray) = floatArrayOf(
        a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
        a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
        a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
        a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
    )
    private val base = axis(1.0, 0.1, 0.0, 80.0) // watch on edge, so both lever directions tilt it
    /** H-pattern: forward/back is wrist pitch (x), across the gate is yaw (z). */
    private val pose = mapOf(
        "N" to base,
        "1" to mul(base, mul(axis(1.0, 0.0, 0.0, -12.0), axis(0.0, 0.0, 1.0, 9.0))),
        "2" to mul(base, mul(axis(1.0, 0.0, 0.0, 12.0), axis(0.0, 0.0, 1.0, 9.0))),
        "3" to mul(base, axis(1.0, 0.0, 0.0, -12.0)),
        "4" to mul(base, axis(1.0, 0.0, 0.0, 12.0)),
        "5" to mul(base, mul(axis(1.0, 0.0, 0.0, -12.0), axis(0.0, 0.0, 1.0, -9.0))),
        "6" to mul(base, mul(axis(1.0, 0.0, 0.0, 12.0), axis(0.0, 0.0, 1.0, -9.0))),
        "R" to mul(base, mul(axis(1.0, 0.0, 0.0, -12.0), axis(0.0, 0.0, 1.0, 20.0))),
        "WHEEL" to mul(base, axis(0.0, 0.0, 1.0, 70.0)),
    )
    private fun jitter(q: FloatArray, i: Int, deg: Double = 0.4) = mul(q, axis(sin(i * 1.7), cos(i * 2.3), 0.5, deg * sin(i * 0.9)))

    /** Runs one capture: optional movement, then a still hold at q. */
    private fun capture(q: FloatArray?, move: Boolean, neutral: FloatArray? = pose["N"], t0: Long = 1_000, holdDeg: Double = 0.4,
                        twitchAt: List<Long> = emptyList(), driftDeg: Double = 0.0): CaptureResult {
        val c = HoldCapture(move, neutral, t0)
        var t = t0
        var i = 0
        if (move) {
            repeat(10) { t += 20; c.feed(t, 0.05, 0.05, neutral) } // still in Neutral a moment
            repeat(15) { t += 20; val r = c.feed(t, 2.2, 1.8, null); if (r !is CaptureResult.Running) return r }
        }
        while (t < t0 + 20_000) {
            t += 20; i++
            val twitch = twitchAt.any { t - t0 in it until it + 60 }
            val qq = q?.let { val d = if (driftDeg > 0) mul(it, axis(1.0, 0.0, 0.0, driftDeg * i / 100.0)) else it; jitter(d, i, holdDeg) }
            val r = c.feed(t, if (twitch) 1.6 else 0.05, if (twitch) 1.5 else 0.05, qq)
            if (r !is CaptureResult.Running) return r
        }
        return CaptureResult.Running
    }
    private fun pass(key: String, q: FloatArray = pose.getValue(key)) = (capture(q, key != "N" && key != "WHEEL") as CaptureResult.Done).pass

    private fun fullDraft(reverse: Boolean = true, override: Map<Pair<String, Int>, FloatArray> = emptyMap()): Map<String, List<CalibPass>> {
        val d = LinkedHashMap<String, MutableList<CalibPass>>()
        CalibrationPlan.full(reverse, wheel = true).forEach { s ->
            val q = override[s.key to s.pass] ?: pose.getValue(s.key)
            d.getOrPut(s.key) { ArrayList() } += pass(s.key, q)
        }
        return d
    }

    // ---- capture quality ----
    @Test fun gearCaptureRecordsTheMovementThenAStillHold() {
        val r = capture(pose.getValue("3"), move = true)
        assertTrue("$r", r is CaptureResult.Done)
        val p = (r as CaptureResult.Done).pass
        assertNotNull("throw time from Neutral", p.throwMs); assertTrue(p.throwMs!! in 250..450)
        assertTrue("peak rotation rate during the throw", p.peakGyro > 2.0)
        assertTrue("travel from Neutral ≈ 12°: ${p.travelDeg}", p.travelDeg in 10.0..14.0)
        assertTrue("still hold", p.spreadDeg < 2.0)
        // direction of the throw: 3rd is a pitch (x) rotation of -12° from Neutral
        val d = p.dir!!
        assertTrue("throw direction ${d.toList()}", d[0] in -14.0..-10.0 && kotlin.math.abs(d[1]) < 2 && kotlin.math.abs(d[2]) < 2)
        val d4 = (capture(pose.getValue("4"), move = true) as CaptureResult.Done).pass.dir!!
        assertTrue("4th goes the other way", d4[0] > 10)
    }

    @Test fun neutralNeedsNoMovement() { assertTrue(capture(pose.getValue("N"), move = false) is CaptureResult.Done) }

    @Test fun idleEngineVibrationStillAllowsAHold() {
        // Dec 20: three Neutral holds in a row timed out while parked with the engine idling. The knob shakes: every
        // other reading is above the calm limits, but the hand isn't moving.
        val q = pose.getValue("N")
        val c = HoldCapture(false, q, 0)
        var t = 0L; var r: CaptureResult = CaptureResult.Running; var i = 0
        while (r is CaptureResult.Running && t < 13_000) { t += 20; i++; val hi = i % 2 == 0; r = c.feed(t, if (hi) 0.45 else 0.05, if (hi) 0.8 else 0.1, jitter(q, i)) }
        assertTrue("vibration averages out: $r", r is CaptureResult.Done)
    }

    /**
     * Three sensors interleaved at 50 Hz each, like the watch (gyro, linear acceleration, rotation vector). The knob
     * buzzes at the V6's idle firing rate (≈37.5 Hz, aliased by the 50 Hz sampling): |a| up to 1.4 m/s², |ω| up to
     * 0.5 rad/s, wrist orientation within ±0.3°. The pre-fix rule averaged |a| (mean ≈0.9 m/s² > 0.6) and never locked.
     */
    private fun idleStream(c: HoldCapture, q: FloatArray, from: Long, until: Long, accAmp: Double = 1.4, gyroAmp: Double = 0.5,
                           pose: (Long) -> FloatArray = { q }, gyroAt: (Long) -> Double? = { null }): CaptureResult {
        var t = from; var i = 0
        var r: CaptureResult = CaptureResult.Running
        var lastAcc = 0.0; var lastGyro = 0.0
        while (t < until && r is CaptureResult.Running) {
            t += 20; i++
            val ph = 2 * Math.PI * 37.5 * t / 1000.0
            lastGyro = gyroAt(t) ?: kotlin.math.abs(gyroAmp * sin(ph + 0.7))
            r = c.feed(t, lastGyro, lastAcc, null); if (r !is CaptureResult.Running) break
            lastAcc = kotlin.math.abs(accAmp * sin(ph + 2.1))
            r = c.feed(t + 6, lastGyro, lastAcc, null); if (r !is CaptureResult.Running) break
            r = c.feed(t + 13, lastGyro, lastAcc, jitter(pose(t), i, 0.3))
        }
        return r
    }

    @Test fun idleVibrationOnTheKnobLocksTheNeutralHold() {
        val q = pose.getValue("N")
        val c = HoldCapture(false, q, 0)
        val r = idleStream(c, q, 0, 12_500)
        assertTrue("steady hand on an idling engine locks: $r · ${c.stats.line()}", r is CaptureResult.Done)
        assertTrue("locked within 3 s, not near the timeout (${c.stats.line()})", (r as CaptureResult.Done).pass.at < 3_000)
        assertTrue("the vibration was seen and set aside", c.stats.vibrationIgnored > 0)
        assertTrue("orientation drove it", c.stats.orientationEvents > 50)
    }

    /**
     * Jay's drive, 2026-12-25 18:21: 18 holds in a row failed "moved" after ~0.4 s with the wrist nearly still (gyro 0.02-0.1
     * rad/s). The watch's "linear" acceleration read 10-11 m/s² at rest: gravity was still in it, and the hold took that for a jolt.
     */
    @Test fun gravityInTheAccelerationReadingDoesNotFailTheHold() {
        for (needsMove in listOf(false, true)) {
            val c = HoldCapture(needsMove, pose["N"], 0)
            var t = 0L; var i = 0; var r: CaptureResult = CaptureResult.Running
            fun feed(gyro: Double, q: FloatArray) { t += 20; i++; r = c.feed(t, gyro, 10.3 + 0.5 * sin(i * 1.1), null); if (r is CaptureResult.Running) r = c.feed(t + 7, gyro, 10.3, jitter(q, i, 0.2)) }
            if (needsMove) {
                repeat(25) { feed(0.05, pose.getValue("N")) }
                assertEquals("gravity isn't the shift out of Neutral", HoldCapture.Phase.WAIT_MOVE, c.phase)
                repeat(12) { feed(2.2, pose.getValue("3")) }
            }
            while (r is CaptureResult.Running && t < 13_000) feed(0.05, pose.getValue("3"))
            assertTrue("needsMove=$needsMove: $r · ${c.stats.line()}", r is CaptureResult.Done)
        }
    }

    @Test fun movingTheShifterDuringTheHoldStillResetsIt() {
        val q = pose.getValue("N")
        // hold starts ~0.5 s in; at 0.9 s the hand moves the lever: 1.5 rad/s for 150 ms and the wrist turns 12°
        val moved = { t: Long -> if (t in 900..1_050) mul(q, axis(1.0, 0.0, 0.0, 12.0 * (t - 900) / 150.0)) else if (t > 1_050) mul(q, axis(1.0, 0.0, 0.0, 12.0)) else q }
        val c = HoldCapture(false, null, 0)
        val r = idleStream(c, q, 0, 12_500, pose = moved, gyroAt = { t -> if (t in 900..1_050) 1.5 else null })
        assertTrue("restarted once and then locked at the new pose: $r · ${c.stats.line()}", r is CaptureResult.Done && c.stats.holdRestarts == 1)
        // a second movement after the restart fails the step, like before
        val twice = { t: Long -> when { t < 900 -> q; t < 2_600 -> mul(q, axis(1.0, 0.0, 0.0, 12.0)); else -> mul(q, axis(1.0, 0.0, 0.0, 24.0)) } }
        val c2 = HoldCapture(false, null, 0)
        val r2 = idleStream(c2, q, 0, 12_500, pose = twice, gyroAt = { t -> if (t in 900..1_050 || t in 2_600..2_750) 1.5 else null })
        assertEquals("moved twice: ${c2.stats.line()}", "moved", (r2 as CaptureResult.Failed).reason)
    }

    @Test fun aWanderingWristTimesOutWithTheReason() {
        val q = pose.getValue("N")
        val c = HoldCapture(false, null, 0)
        // the wrist keeps rocking ±4° at 1 Hz: never steady over 300 ms
        val r = idleStream(c, q, 0, 12_500, accAmp = 0.2, gyroAmp = 0.1, pose = { t -> mul(q, axis(1.0, 0.0, 0.0, 4.0 * sin(2 * Math.PI * t / 1000.0))) })
        val f = r as CaptureResult.Failed
        assertEquals("timeout", f.reason)
        assertTrue("says what it saw: ${f.message}", f.message.contains("steady") && c.stats.calmBreaks + c.stats.holdRestarts > 0)
        // no orientation at all: says so instead of a generic timeout
        val c3 = HoldCapture(false, null, 0)
        var t = 0L; var r3: CaptureResult = CaptureResult.Running
        while (r3 is CaptureResult.Running) { t += 7; r3 = c3.feed(t, 0.6, 1.0, null) }
        assertTrue((r3 as CaptureResult.Failed).message.contains("orientation"))
    }

    @Test fun noSensorSamplesIsReportedNotSilent() {
        assertNull(CaptureWatchdog.check(startedAt = 0, lastSampleAt = 2_500, now = 3_000))
        assertEquals("noSamples", CaptureWatchdog.check(startedAt = 0, lastSampleAt = null, now = 3_100)?.reason)
        assertEquals("noSamples", CaptureWatchdog.check(startedAt = 0, lastSampleAt = 1_000, now = 4_200)?.reason)
    }

    @Test fun movingDuringTheHoldAsksForARetry() {
        // one settle twitch after the hold began is forgiven, a second one fails the capture
        // (the calm check is averaged over ~80 ms for idle vibration, so the hold starts ~0.3 s after the shift)
        val ok = capture(pose.getValue("2"), move = true, twitchAt = listOf(900))
        assertTrue("one restart allowed: $ok", ok is CaptureResult.Done)
        val r = capture(pose.getValue("2"), move = true, twitchAt = listOf(900, 1700))
        assertEquals("moved", (r as CaptureResult.Failed).reason)
    }

    @Test fun slowDriftDuringTheHoldIsCaughtByTheSpread() {
        // a wrist that keeps turning is never accepted: either the hold spread catches it or it never counts as steady
        val r = capture(pose.getValue("4"), move = true, driftDeg = 30.0)
        assertTrue("$r", r is CaptureResult.Failed && r.reason in setOf("moved", "timeout"))
    }

    @Test fun noMovementOrNoOrientationFailWithAReason() {
        val c = HoldCapture(true, pose["N"], 0)
        var r: CaptureResult = CaptureResult.Running
        var t = 0L
        while (r is CaptureResult.Running) { t += 20; r = c.feed(t, 0.05, 0.05, pose["N"]) }
        assertEquals("noMove", (r as CaptureResult.Failed).reason)
        assertEquals("noOrientation", (capture(null, move = true) as CaptureResult.Failed).reason)
    }

    /** Jay 2026-12-24: the lever is already in gear and the gear is tapped on the phone: a still hold, no throw needed. */
    @Test fun aGearPickedOnThePhoneNeedsOnlyTheHold() {
        val c = HoldCapture(false, null, 0) // Neutral may not have been held yet
        val r = idleStream(c, pose.getValue("3"), 0, 12_500)
        assertTrue("$r · ${c.stats.line()}", r is CaptureResult.Done)
        assertNull((r as CaptureResult.Done).pass.throwMs)
        val d = pose.filterKeys { it != "WHEEL" }.mapValues { (k, q) -> List(2) { (capture(q, move = false, neutral = if (k == "N") null else pose["N"]) as CaptureResult.Done).pass } }
        val p = ShifterCalibration.evaluate(d, null, "w", 0).profile
        assertNotNull("a profile from holds alone", p)
        assertEquals("4", ShifterClassifier.classify(p, pose.getValue("4")).gear)
        // one gear on top of a saved profile: complete once it was held twice, not before
        val one = mapOf("2" to d.getValue("2"))
        assertNull(ShifterCalibration.evaluate(one.mapValues { it.value.take(1) }, p, "w", 0).profile)
        assertEquals(2, ShifterCalibration.evaluate(one, p, "w", 0).profile!!.version)
    }

    @Test fun gearsAreStillNamedAfterTheCarTurns() {
        val p = ShifterCalibration.evaluate(fullDraft(), null, "w", 0).profile!!
        for (heading in listOf(90.0, 200.0)) for (g in CalibrationPlan.GEARS)
            assertEquals("gear $g, car turned $heading°", g, ShifterClassifier.classify(p, mul(axis(0.0, 0.0, 1.0, heading), pose.getValue(g))).gear)
    }

    // ---- two passes, profile, classifier ----
    @Test fun twoCleanPassesMakeAProfileThatNamesEveryGear() {
        val ev = ShifterCalibration.evaluate(fullDraft(), null, "SM-L705U", 5_000)
        assertTrue("no issues: ${ev.issues.map { it.text }}", ev.issues.isEmpty())
        val p = ev.profile!!
        assertEquals(1, p.version); assertEquals("right", p.wrist); assertEquals(ShifterProfile.CAR, p.car)
        assertEquals(setOf("1", "2", "3", "4", "5", "6", "R"), p.gears.keys)
        assertNotNull(p.wheel)
        assertTrue("confidence ${p.confidence}", p.confidence > 20)
        p.gears.values.forEach { assertEquals("ok", it.status); assertEquals(2, it.passes.size) }
        for (g in listOf("1", "2", "3", "4", "5", "6", "R")) {
            val c = ShifterClassifier.classify(p, jitter(pose.getValue(g), 7, 1.0))
            assertEquals("gear $g: $c", g, c.gear)
            assertTrue(c.confidence > 0)
        }
    }

    @Test fun weakEvidenceIsUnknown() {
        val p = ShifterCalibration.evaluate(fullDraft(), null, "w", 0).profile!!
        assertEquals("hand on the wheel / reaching", "far", ShifterClassifier.classify(p, pose.getValue("WHEEL")).reason)
        assertNull(ShifterClassifier.classify(p, pose.getValue("WHEEL")).gear)
        // halfway between 3rd and 4th: neither is clearly nearer
        val mid = ShifterCalibration.meanQuat(listOf(pose.getValue("3"), pose.getValue("4")))
        val c = ShifterClassifier.classify(p, mid)
        assertNull("$c", c.gear)
        assertEquals("no profile", "noProfile", ShifterClassifier.classify(null, base).reason)
    }

    @Test fun aGearThatDoesNotRepeatIsFlaggedAndNeverNamed() {
        val off = mul(pose.getValue("2"), axis(1.0, 0.0, 0.0, 9.0))
        val ev = ShifterCalibration.evaluate(fullDraft(override = mapOf(("2" to 2) to off)), null, "w", 0)
        assertTrue(ev.issues.any { it is CalibIssue.NotRepeatable && it.gears == listOf("2") })
        val p = ev.profile!!
        assertEquals("notRepeatable", p.gears.getValue("2").status)
        assertNull(ShifterClassifier.classify(p, pose.getValue("2")).gear)
        assertEquals("redo just that gear", listOf("2", "2"), CalibrationPlan.redo(ev.issues.first { it is CalibIssue.NotRepeatable }.gears).map { it.key })
    }

    @Test fun lookAlikeGearsAreFlaggedRedoneAloneAndTheVersionGoesUp() {
        val near3 = mul(pose.getValue("3"), axis(0.0, 0.0, 1.0, 2.0))
        val ev = ShifterCalibration.evaluate(fullDraft(override = mapOf(("5" to 1) to near3, ("5" to 2) to near3)), null, "w", 0)
        val amb = ev.issues.filterIsInstance<CalibIssue.Ambiguous>()
        assertEquals(1, amb.size); assertEquals(listOf("3", "5"), amb[0].gears)
        val p1 = ev.profile!!
        assertEquals(listOf("3" to "5"), p1.ambiguous)
        assertEquals("an ambiguous pair means confidence 0", 0, p1.confidence)
        assertNull("3rd vs 5th: Unknown, never a guess", ShifterClassifier.classify(p1, pose.getValue("3")).gear)
        assertEquals("other gears still work", "2", ShifterClassifier.classify(p1, pose.getValue("2")).gear)
        val rows = CalibReview.rows(p1).associateBy { it.key }
        assertEquals("ambiguous", rows.getValue("3").status); assertEquals("5", rows.getValue("3").nearest)
        assertTrue(rows.getValue("1").reliable)
        assertTrue(CalibReview.summary(p1), CalibReview.summary(p1).contains("Unknown for: 3rd (ambiguous), 5th (ambiguous)"))
        // redo only 3rd and 5th; the rest comes from the saved profile
        val redo = LinkedHashMap<String, MutableList<CalibPass>>()
        CalibrationPlan.redo(listOf("3", "5")).forEach { s -> redo.getOrPut(s.key) { ArrayList() } += pass(s.key) }
        val ev2 = ShifterCalibration.evaluate(redo, p1, "w", 9_000)
        assertTrue(ev2.issues.map { it.text }.toString(), ev2.issues.isEmpty())
        val p2 = ev2.profile!!
        assertEquals(2, p2.version); assertEquals(p1.createdAt, p2.createdAt); assertEquals(9_000, p2.updatedAt)
        assertEquals("3", ShifterClassifier.classify(p2, pose.getValue("3")).gear)
        assertEquals("5", ShifterClassifier.classify(p2, pose.getValue("5")).gear)
    }

    @Test fun anIncompleteDraftNeverReplacesTheSavedProfile() {
        val d = fullDraft(reverse = false).toMutableMap(); d.remove("6")
        val ev = ShifterCalibration.evaluate(d, null, "w", 0)
        assertNull(ev.profile)
        assertTrue(ev.issues.any { it is CalibIssue.Missing && it.gears == listOf("6") })
        // one pass only is not enough either
        val one = fullDraft(reverse = false).mapValues { it.value.take(1) }
        assertNull(ShifterCalibration.evaluate(one, null, "w", 0).profile)
    }

    @Test fun reverseIsOptional() {
        val p = ShifterCalibration.evaluate(fullDraft(reverse = false), null, "w", 0).profile!!
        assertFalse(p.gears.containsKey("R"))
        assertEquals(listOf("N", "1", "2", "3", "4", "5", "6", "N", "1", "2", "3", "4", "5", "6"), CalibrationPlan.full(false, false).map { it.key })
    }

    @Test fun profileJsonRoundTripsAndFeedsTheThrowLogic() {
        val p = ShifterCalibration.evaluate(fullDraft(), null, "SM-L705U", 1234).profile!!
        val back = ShifterProfile.fromJson(p.toJson().toString())!!
        assertEquals(p.version, back.version); assertEquals(p.gears.keys, back.gears.keys); assertEquals(p.ambiguous, back.ambiguous)
        p.gears.forEach { (k, g) -> val a = WristKinematicsCore.angleDeg(g.mean, back.gears.getValue(k).mean); assertTrue("$k $a", a < 0.5) }
        assertEquals(setOf("N", "1", "2", "3", "4", "5", "6", "R", "WHEEL"), back.gates().keys)
        assertNull("older gate save is not schema 2", ShifterProfile.fromJson("{\"1\":[1,0,0,0]}"))
        assertNull(ShifterProfile.fromJson(null))
    }

    /** Regenerates the shared fixture: WRITE_SHIFTER_FIXTURE=1 gradle -p wear testReleaseUnitTest --tests '*ShifterCalibrationTest*' */
    @Test fun writeFixtureWhenAsked() {
        if (System.getenv("WRITE_SHIFTER_FIXTURE") != "1") return
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "app.json").exists() }
        val p = ShifterCalibration.evaluate(fullDraft(), null, "SM-L705U", 1_765_700_000_000).profile!!
        File(root, "packages/telemetry-core/fixtures/shifter-profile-v2.json").writeText(p.toJson().toString(1) + "\n")
    }

    /** The contract sample both suites read: a schema-2 profile as the watch writes it. */
    @Test fun sharedFixtureIsAValidProfile() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "app.json").exists() }
        val f = File(root, "packages/telemetry-core/fixtures/shifter-profile-v2.json")
        val p = ShifterProfile.fromJson(f.readText())
        assertNotNull("fixture parses", p)
        assertEquals(ShifterProfile.SCHEMA, p!!.toJson().getInt("schema"))
        p.gears.forEach { (k, g) -> assertEquals(k, ShifterClassifier.classify(p, g.mean).gear) }
    }

    // ---- review wording (Jay, 1.1): X / Y gates reliable, plain language, numbers behind a tap ----
    @Test fun reviewScoreCountsOnlyTheGatesTestedInThisReview() {
        val rows = listOf(
            CalibRow("N", "ok", 1.0, null, null, null),
            CalibRow("1", "ok", 1.2, "2", 20.0, 400), CalibRow("2", "ok", 1.0, "1", 20.0, 380),
            CalibRow("3", "ambiguous", 1.1, "4", 3.2, 410), CalibRow("4", "ambiguous", 1.3, "3", 3.2, 420),
            CalibRow("5", "notRepeatable", 7.5, "6", 15.0, 500), CalibRow("6", "ok", 1.0, "5", 15.0, 450),
            CalibRow("WHEEL", "ok", 1.0, null, null, null),
        )
        assertEquals("full round: 6 gates, Neutral and wheel are not gates", 3 to 6, CalibReview.score(rows, rows.map { it.key }.toSet()))
        assertEquals("after Redo Flagged of 3 4 5 + 2", 1 to 4, CalibReview.score(rows, setOf("2", "3", "4", "5")))
        assertEquals("1 / 4 GATES RELIABLE", CalibReview.scoreText(1 to 4))
        assertEquals("3RD · TOO SIMILAR TO 4TH", CalibReview.plain(rows[3]))
        assertEquals("5TH · TRY AGAIN", CalibReview.plain(rows[5]))
        assertNull(CalibReview.plain(rows[1]))
        val d = CalibReview.details(rows[3])
        assertTrue(d, d.contains("1.1°") && d.contains("4TH 3.2° away") && d.contains("410 ms"))
    }
}
