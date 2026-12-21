package com.jay.zlink.wear

import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The Watch Ultra wrist cockpit with no Android in it (JVM-tested): link state, which cues may buzz, and what
 * the circular face shows. Fixed layout: segmented RPM ring on the perimeter, current gear in the centre, RPM
 * (or RPM to shift) under it, one small link dot at the top.
 *
 *   IDLE       ring = rpm sweep (dim), gear, rpm
 *   APPROACH   ring fills toward the shift target (white), "1,200 TO SHIFT"
 *   READY      whole ring amber, "300 RPM"
 *   SHIFT      whole ring solid Z-Yellow (thick), white "↑ 4TH" in the centre. No flashing.
 *   OVER_REV   whole ring steady red, "OVER-REV" label, "↑ 4TH" (verified rpm past the limit)
 *   POST       ring tinted by shift quality for a second: "ON TARGET" when the phone judged it, else "SHIFT CONFIRMED"
 *   RPM_STALE  phone connected but its rpm reading went stale: ring dimmed, "RPM STALE", shift cues paused
 *   LINK_LOST  frames stopped: ring dimmed, "LINK LOST", shift cues suspended until fresh telemetry returns
 *   CRITICAL   COOLANT TEMP / OIL TEMP from a fresh verified reading over its configured limit: steady red ring
 *
 * The green link dot means fresh data the shift cues can use: green = live and rpm fresh, amber = connected
 * but rpm stale, red = link lost.
 */
object CockpitRules {
    /** frames come at ~4 Hz (10 Hz while the light is lit): six missed frames = link lost */
    const val LINK_LOST_MS = 1_500L
    /** no frames this long (and no session end) = the drive is over (same as the background service rule) */
    const val DRIVE_END_MS = 120_000L
    /** bookmark confirmation on the cockpit */
    const val BOOKMARK_SHOW_MS = 1_500L
    /** "SAVED ON WATCH · PENDING SYNC" stays a little longer: it is read after the link dropped */
    const val BOOKMARK_PENDING_SHOW_MS = 3_000L

    enum class Link { NONE, LIVE, LOST }

    /** NONE = no drive on the wrist (parked view); LIVE = fresh frames; LOST = a drive whose frames stopped. */
    fun link(now: Long, lastFrameAt: Long?, sessionEndedAt: Long): Link {
        if (lastFrameAt == null || lastFrameAt <= sessionEndedAt) return Link.NONE
        val age = now - lastFrameAt
        return when {
            age < LINK_LOST_MS -> Link.LIVE
            age < DRIVE_END_MS -> Link.LOST
            else -> Link.NONE
        }
    }

    /** Shift cues (not safety alerts) that must wait for fresh telemetry while the link is lost. */
    fun isShiftCue(kind: String) = kind.startsWith("sl") || kind == "street" || kind == "spiritedPre" || kind == "spiritedShift" || kind == "track" || kind == "revMatch"

    /**
     * Should a cue that passed CueGate play? Safety alerts always; shift cues only while frames are fresh and the
     * phone's rpm reading is fresh. framesExpected = something on the watch is listening for frames (cockpit open,
     * linked service, demo). When nothing listens there is no way to know, and CueGate's age check is the only guard.
     */
    fun admitCue(kind: String, link: Link, framesExpected: Boolean, rpmStale: Boolean = false): Boolean =
        !(isShiftCue(kind) && framesExpected && (link == Link.LOST || (link == Link.LIVE && rpmStale)))
}

/** A condition that takes over the face: label on top, reading under the gear. */
data class CriticalAlert(val label: String, val value: String)

/**
 * The critical face, decided on the watch from the frame itself, not from a cue. Only channels verified on the
 * RZ34 (first drive 2026-12-13: PID 05 coolant, PID 5C oil temp) with a reading younger than FRESH_MS and over a
 * configured limit; unverified channels (oil pressure) and estimates (knock) still buzz but never take over the face.
 * Over-rev is its own state (OVER_REV), driven by the same verified rpm as the shift light.
 * Limits come from the phone's Garage settings in every frame (coolLimC / oilLimC, src/wear/watchCoach.ts
 * watchTempLimits), so the face turns red at the same reading as the phone banner. A frame without them (older
 * phone) or with a non-number uses the safe defaults (coolant 225 °F, oil 245 °F); values are clamped to the same
 * ranges as the phone. Over the limit = strictly above it, like the phone; clears CLEAR_C below the limit.
 */
class CriticalWatch {
    private var coolOn = false
    private var oilOn = false

    fun update(link: CockpitRules.Link, f: TelemetryFrame?): CriticalAlert? {
        if (f == null || link != CockpitRules.Link.LIVE) return null
        coolOn = latch(coolOn, f.coolC, f.coolAge, coolLimit(f))
        oilOn = latch(oilOn, f.oilC, f.oilAge, oilLimit(f))
        return when {
            oilOn -> CriticalAlert("OIL TEMP", temp(f.oilC!!, f.imperial))
            coolOn -> CriticalAlert("COOLANT TEMP", temp(f.coolC!!, f.imperial))
            else -> null
        }
    }

    private fun latch(on: Boolean, c: Double?, age: Long?, limit: Double): Boolean {
        if (c == null || age == null || age > FRESH_MS) return false
        return if (on) c > limit - CLEAR_C else c > limit
    }

    companion object {
        const val COOLANT_C = 107.2 // 225 °F, default when the phone sends no limit
        const val OIL_C = 118.3 // 245 °F, default when the phone sends no limit
        /** same clamp ranges as TEMP_LIMIT_RANGE in src/wear/watchCoach.ts */
        const val COOL_MIN_C = 80.0
        const val COOL_MAX_C = 125.0
        const val OIL_MIN_C = 90.0
        const val OIL_MAX_C = 150.0
        const val CLEAR_C = 3.0
        private fun lim(v: Double?, lo: Double, hi: Double, dflt: Double) = if (v == null || v.isNaN() || v.isInfinite()) dflt else v.coerceIn(lo, hi)
        fun coolLimit(f: TelemetryFrame?) = lim(f?.coolLimC, COOL_MIN_C, COOL_MAX_C, COOLANT_C)
        fun oilLimit(f: TelemetryFrame?) = lim(f?.oilLimC, OIL_MIN_C, OIL_MAX_C, OIL_C)
        /** temperatures are read in the slow loop (a few seconds apart); older than this is not "fresh" */
        const val FRESH_MS = 15_000L
        fun temp(c: Double, imperial: Boolean) = if (imperial) "${(c * 9 / 5 + 32).roundToInt()}°F" else "${c.roundToInt()}°C"
    }
}

/**
 * Parked view: what happened to watch-only (Watch Solo) trips, from the store's own count and the last sync note.
 * Saved-and-waiting is said plainly; "saved on phone" only after the phone acknowledged the import (SoloSync.onAck).
 */
object SoloStatus {
    data class Line(val text: String, val waiting: Boolean)
    fun line(pending: Int, note: String?): Line? = when {
        pending > 0 -> Line("$pending watch trip${if (pending == 1) "" else "s"} saved · waiting for the phone", true)
        note != null -> Line(note, false)
        else -> null
    }
}

/** What the cockpit says about the last bookmark. */
enum class BookmarkMark { NONE, SENT, PENDING }

enum class Tone { WHITE, DIM, FAINT, YELLOW, AMBER, RED, GREEN, TEAL, ORANGE, CYAN }
enum class CockpitState { IDLE, APPROACH, READY, SHIFT, OVER_REV, POST, RPM_STALE, LINK_LOST, CRITICAL }

data class CockpitIn(
    val link: CockpitRules.Link,
    val demo: Boolean,
    val ambient: Boolean,
    val rpm: Double?,
    val gear: Int?,
    val target: Double?,
    val stage: ShiftStage,
    val fill: Double,
    val next: Int?,
    val quality: String?,
    /** critical condition from CriticalWatch, or null */
    val critical: CriticalAlert?,
    val bookmark: BookmarkMark = BookmarkMark.NONE,
    /** phone connected, rpm reading stale */
    val rpmStale: Boolean = false,
)

data class CockpitView(
    val state: CockpitState,
    val segments: Int,
    val lit: Int,
    val ringTone: Tone,
    val ringAlpha: Float,
    val ringThick: Boolean,
    /** gear ("4", "N", "R", "—") or the shift prompt ("↑ 4TH") */
    val center: String,
    val centerTone: Tone,
    val prompt: Boolean,
    val sub: String,
    val subTone: Tone,
    val label: String?,
    val labelTone: Tone,
    val linkTone: Tone,
    val badge: String?,
)

object CockpitCore {
    const val RPM_MAX = 7500.0
    val SEGMENTS = ShiftLightConfig.SEGMENTS_WATCH

    /** Unknown gear (no ratio match) is a dash, never a guess. */
    fun gearLabel(g: Int?): String = when { g == null -> "—"; g == 0 -> "N"; g < 0 -> "R"; else -> g.toString() }

    fun rpmText(rpm: Double?): String = rpm?.let { String.format(Locale.US, "%,d", it.roundToInt()) } ?: "—"

    /** RPM to the target in 50s, never negative. */
    fun toGo(rpm: Double?, target: Double?): Long? = if (rpm == null || target == null) null else max(0L, jsRound((target - rpm) / 50.0) * 50)

    /** Ring segments lit by rpm: full at the shift target (or at RPM_MAX without one). */
    fun rpmSegments(rpm: Double?, target: Double?): Int {
        val r = rpm ?: return 0
        val top = target ?: RPM_MAX
        return ShiftLightCore.litSegments((r / top).coerceIn(0.0, 1.0), SEGMENTS)
    }

    fun view(i: CockpitIn): CockpitView {
        val n = SEGMENTS
        val linkTone = when (i.link) { CockpitRules.Link.LIVE -> if (i.rpmStale) Tone.AMBER else Tone.GREEN; CockpitRules.Link.LOST -> Tone.RED; else -> Tone.DIM }
        val badge = if (i.demo) "DEMO" else null
        val gear = gearLabel(i.gear)
        val rpm = rpmText(i.rpm)
        val bm = when (i.bookmark) { BookmarkMark.SENT -> "BOOKMARKED"; BookmarkMark.PENDING -> "SAVED ON WATCH · PENDING SYNC"; else -> null }
        fun v(state: CockpitState, lit: Int, tone: Tone, alpha: Float = 1f, thick: Boolean = false, center: String = gear, centerTone: Tone = Tone.WHITE,
              prompt: Boolean = false, sub: String = rpm, subTone: Tone = Tone.DIM, label: String? = bm, labelTone: Tone = Tone.YELLOW) =
            CockpitView(state, n, lit, tone, alpha, thick, center, centerTone, prompt, if (i.ambient && state != CockpitState.LINK_LOST && state != CockpitState.RPM_STALE && state != CockpitState.CRITICAL) "" else sub, subTone, label, labelTone, linkTone, badge)

        if (i.link == CockpitRules.Link.LOST) return v(CockpitState.LINK_LOST, n, Tone.FAINT, 0.25f, center = "—", centerTone = Tone.DIM, sub = "LINK LOST", subTone = Tone.RED,
            label = bm ?: "SHIFT CUES PAUSED", labelTone = if (bm != null) Tone.YELLOW else Tone.DIM)
        i.critical?.let { c -> return v(CockpitState.CRITICAL, n, Tone.RED, thick = true, sub = c.value, label = c.label, labelTone = Tone.RED, subTone = Tone.WHITE) }
        if (i.rpmStale) return v(CockpitState.RPM_STALE, n, Tone.FAINT, 0.25f, sub = "RPM STALE", subTone = Tone.AMBER, label = bm ?: "SHIFT CUES PAUSED", labelTone = if (bm != null) Tone.YELLOW else Tone.DIM)
        val prompt = ShiftLightCore.prompt(i.next).ifEmpty { "SHIFT" }
        return when (i.stage) {
            ShiftStage.SHIFT -> v(CockpitState.SHIFT, n, Tone.YELLOW, thick = true, center = prompt, prompt = true, sub = "SHIFT NOW", subTone = Tone.WHITE)
            ShiftStage.OVER_REV -> v(CockpitState.OVER_REV, n, Tone.RED, thick = true, center = prompt, prompt = true, sub = rpm, subTone = Tone.WHITE, label = "OVER-REV", labelTone = Tone.RED)
            ShiftStage.READY -> v(CockpitState.READY, n, Tone.AMBER, sub = "${toGo(i.rpm, i.target) ?: 0} RPM", subTone = Tone.AMBER)
            ShiftStage.APPROACH -> v(CockpitState.APPROACH, max(rpmSegments(i.rpm, i.target), 1), Tone.WHITE,
                sub = toGo(i.rpm, i.target)?.let { "${String.format(Locale.US, "%,d", it)} TO SHIFT" } ?: rpm, subTone = Tone.WHITE)
            ShiftStage.POST -> v(CockpitState.POST, n, qualityTone(i.quality), alpha = 0.85f, label = bm ?: qualityText(i.quality).ifEmpty { null }, labelTone = qualityTone(i.quality))
            ShiftStage.OFF -> v(CockpitState.IDLE, rpmSegments(i.rpm, i.target), Tone.DIM, alpha = if (i.ambient) 0.6f else 0.9f)
        }
    }

    /** "ON TARGET" only when the phone judged the shift against the target; a bare gear change is "SHIFT CONFIRMED". */
    fun qualityText(q: String?): String = when (q) { "good" -> "ON TARGET"; "ok" -> "A LITTLE LATE"; "late" -> "LATE SHIFT"; "early" -> "SHORT SHIFT"; else -> "SHIFT CONFIRMED" }
    fun qualityTone(q: String?) = when (q) { "good" -> Tone.TEAL; "ok" -> Tone.YELLOW; "late" -> Tone.ORANGE; "early" -> Tone.CYAN; else -> Tone.TEAL }
}

/**
 * Bookmark timestamps for replay. Frames carry the phone's send time (t); receivedAt - t is the phone→watch
 * clock offset plus Bluetooth latency. Wear OS normally keeps the watch clock on the phone's, so the minimum
 * of that over recent frames is just latency (tens of ms) and the watch time is sent unchanged. Only a real
 * clock difference (|skew| over SKEW_FIX_MS) is corrected, so a watch bookmark lands on the same replay moment.
 */
class BookmarkClock {
    private val recent = ArrayDeque<Long>()
    fun frame(receivedAt: Long, phoneT: Long?) {
        if (phoneT == null || phoneT <= 0) return
        recent.addLast(receivedAt - phoneT)
        while (recent.size > WINDOW) recent.removeFirst()
    }
    /**
     * Shift cues carry the phone send time too. With the watch app closed no frames arrive (only the background
     * listener runs), so cues are the only clock samples. Used once CUE_MIN_SAMPLES are in, so one cue that really
     * was queued over a Bluetooth gap can't pass as "on time" by itself.
     */
    private val cueRecent = ArrayDeque<Long>()
    fun cue(receivedAt: Long, phoneT: Long?) {
        if (phoneT == null || phoneT <= 0) return
        cueRecent.addLast(receivedAt - phoneT)
        while (cueRecent.size > WINDOW) cueRecent.removeFirst()
    }
    /** Last skew saved on the watch (WatchPrefs), used until this session's first frame arrives. */
    var seeded: Long? = null
    /** watch minus phone clock estimate (ms), null before any frame (and no saved estimate) */
    val skewMs: Long? get() = recent.minOrNull() ?: seeded ?: (if (cueRecent.size >= CUE_MIN_SAMPLES) cueRecent.minOrNull() else null)
    /** Phone-clock time for a bookmark pressed at watch time t. */
    fun phoneTime(t: Long): Long { val s = skewMs ?: return t; return if (abs(s) > SKEW_FIX_MS) t - s else t }
    /**
     * Watch-clock time for a phone timestamp (cue age check). The Dec 17 drive: every cue arrived "2.6 s late" and was
     * dropped as stale; the steady 2.6 s was the watch clock running ahead of the phone's, not Bluetooth lag.
     */
    fun watchTime(phoneT: Long): Long { val s = skewMs ?: return phoneT; return if (abs(s) > SKEW_FIX_MS) phoneT + s else phoneT }

    companion object { const val WINDOW = 40; const val SKEW_FIX_MS = 500L; const val CUE_MIN_SAMPLES = 3 }
}
