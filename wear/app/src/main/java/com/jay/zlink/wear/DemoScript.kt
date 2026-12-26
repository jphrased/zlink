package com.jay.zlink.wear

/**
 * Parked Demo Drive script (pure, JVM-tested). Runs a made-up pull through the real ShiftLightCore and the real
 * cue path on the watch (CueGate + link-lost rule + haptic preset), so the whole sequence can be checked indoors
 * with the wrist lowered:
 *
 *   1. 2nd gear pull: ring fills → READY (buzz) → SHIFT NOW ↑ 3RD (buzz) → clutch → 3rd locks → POST-SHIFT tint
 *   2. cruise in 3rd for a few seconds
 *   3. 3rd gear pull: READY (buzz), then the phone link drops for ~4 s: LINK LOST, ring dimmed.
 *      While it is down the "phone" keeps running the light: its Shift Now gets through mid-outage (silent: no
 *      fresh frames), its over-rev cue is queued and arrives seconds late after the reconnect (silent: stale),
 *      and Get Ready is delivered a second time (silent: duplicate).
 *   4. frames return (4th, cruising): the cockpit goes live again with no stale buzz.
 *
 * The climb near the target is slowed (500 rpm/s) so Get Ready and Shift Now are ~0.6 s apart and easy to tell
 * apart by feel; a real 2nd-gear pull puts them closer.
 */
data class DemoCue(val kind: String, val sl: String, val next: Int?, val q: String?, val seq: Long, val sentAtMs: Long)

data class DemoStep(
    val atMs: Long,
    /** null = no frame this step (link down) */
    val frame: DemoFrame?,
    val cues: List<DemoCue>,
    val caption: String?,
)

data class DemoFrame(val rpm: Double, val gear: Int?, val kph: Double, val target: Double, val out: ShiftLightOut)

object DemoScript {
    const val STEP_MS = 50L
    const val TARGET = 6400.0
    const val OUTAGE_MS = 4_000L
    /** measured on this car, as the phone uses */
    private const val TIRE_CIRC_M = 2.07
    private val RATIOS = doubleArrayOf(3.794, 2.324, 1.624, 1.271, 1.0, 0.794)

    fun build(): List<DemoStep> {
        val core = ShiftLightCore()
        val steps = ArrayList<DemoStep>()
        var t = 0L
        var seq = 0L
        var caption: String? = "DEMO · 2ND GEAR PULL"
        var lastReady: DemoCue? = null
        val queued = ArrayList<DemoCue>()

        fun cueFor(ev: ShiftStage?, out: ShiftLightOut, at: Long): DemoCue? = when (ev) {
            ShiftStage.READY -> DemoCue("slReady", "ready", out.nextGear, null, ++seq, at).also { lastReady = it }
            ShiftStage.SHIFT -> DemoCue("slShift", "shift", out.nextGear, null, ++seq, at)
            ShiftStage.OVER_REV -> DemoCue("slOver", "overRev", out.nextGear, null, ++seq, at)
            ShiftStage.POST -> DemoCue("slPost", "post", null, out.quality, ++seq, at)
            else -> null
        }
        fun step(rpm: Double, gear: Int?, throttle: Double, up: Boolean = true, extra: List<DemoCue> = emptyList()) {
            val kph = if (gear != null && gear > 0) rpm * TIRE_CIRC_M * 60 / (RATIOS[gear - 1] * 3.538 * 1000) else 60.0
            val out = core.feed(ShiftLightIn(t, rpm, gear, throttle, kph, TARGET, 60))
            val c = cueFor(out.event, out, t)
            // while the link is down the phone still runs the light; its cues are queued (see the outage below)
            steps += DemoStep(t, if (up) DemoFrame(rpm, gear, kph, TARGET, out) else null, if (up) extra + listOfNotNull(c) else extra, caption)
            if (!up && c != null) queued += c
            t += STEP_MS
        }

        // 1. 2nd gear pull: quick climb, then slow near the target so Ready and Shift Now are clearly apart
        var rpm = 4200.0
        repeat(20) { step(rpm, 2, 0.0); } // a second of cruise: gear + rpm visible, ring dim
        while (rpm < 5000) { rpm += 1800 * STEP_MS / 1000.0; step(rpm, 2, 95.0) }
        caption = "GET READY, THEN SHIFT NOW"
        var shiftAt = -1L
        while (shiftAt < 0 || t - shiftAt < 200) {
            if (shiftAt < 0) rpm += 500 * STEP_MS / 1000.0
            step(rpm, 2, 95.0)
            if (shiftAt < 0 && steps.last().frame?.out?.stage == ShiftStage.SHIFT) shiftAt = t
        }
        repeat(6) { rpm -= 250; step(rpm, null, 0.0) } // clutch in ~300 ms
        rpm = TARGET * RATIOS[2] / RATIOS[1]
        caption = "POST-SHIFT"
        repeat(24) { step(rpm, 3, 20.0) }

        // 2. cruise in 3rd
        caption = "CRUISE IN 3RD"
        repeat(40) { step(rpm, 3, 5.0) }

        // 3. 3rd gear pull into Get Ready, then the link drops
        caption = "3RD GEAR PULL"
        while (steps.count { st -> st.cues.any { it.kind == "slReady" } } < 2) { rpm += (if (rpm < 5000) 1500.0 else 500.0) * STEP_MS / 1000.0; step(rpm, 3, 95.0) }
        val ready = lastReady!!
        caption = null // the face says LINK LOST · SHIFT CUES PAUSED itself
        val outageStart = t
        var midSent = false
        while (t - outageStart < OUTAGE_MS) {
            rpm = minOf(rpm + 600 * STEP_MS / 1000.0, ShiftLightConfig.OVER_REV_AT_RPM + 50)
            val extra = ArrayList<DemoCue>()
            // the phone's Shift Now gets through mid-outage while frames are still missing: must stay silent
            if (!midSent && t - outageStart >= 2000 && queued.isNotEmpty()) { midSent = true; extra += queued.removeAt(0) }
            step(rpm, 3, 95.0, up = false, extra = extra)
        }
        // reconnect: the queued over-rev cue arrives seconds late (stale) and Get Ready is delivered again (duplicate)
        caption = "BACK ONLINE · NO STALE BUZZ"
        rpm = 3900.0
        val late = ArrayList<DemoCue>(queued)
        late += ready
        queued.clear()
        step(rpm, 4, 10.0, extra = late)
        repeat(50) { step(rpm, 4, 10.0) }
        caption = "DEMO COMPLETE"
        repeat(30) { step(rpm, 4, 0.0) }
        return steps
    }

    /** Cue JSON as the phone sends it on /zlink/cue (kind, sl, next, q, sid, seq, t). */
    fun cueJson(c: DemoCue, sid: String, sentAt: Long): String = org.json.JSONObject()
        .put("kind", c.kind).put("sl", c.sl).put("next", c.next ?: org.json.JSONObject.NULL).put("q", c.q ?: org.json.JSONObject.NULL)
        .put("sid", sid).put("seq", c.seq).put("t", sentAt).toString()
}
