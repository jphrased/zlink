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
 *   SHIFT      whole ring steady white (thick, high contrast), "↑ 4TH" in the centre. No flashing.
 *   OVER_REV   whole ring steady red, "↑ 4TH", "OVER-REV"
 *   POST       ring tinted by shift quality for a second, "ON THE LIGHT"
 *   LINK_LOST  ring dimmed, "LINK LOST", shift cues suspended until fresh telemetry returns
 *   CRITICAL   oil pressure / knock / engine heat: steady red ring and its own label, above everything else
 */
object CockpitRules {
    /** frames come at ~4 Hz (10 Hz while the light is lit): six missed frames = link lost */
    const val LINK_LOST_MS = 1_500L
    /** no frames this long (and no session end) = the drive is over (same as the background service rule) */
    const val DRIVE_END_MS = 120_000L
    /** a critical alert keeps its own state this long after the cue */
    const val CRITICAL_SHOW_MS = 8_000L
    /** bookmark confirmation on the cockpit */
    const val BOOKMARK_SHOW_MS = 1_500L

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

    fun isCritical(kind: String) = kind == "critical" || kind == "knock" || kind == "heat"

    /**
     * Should a cue that passed CueGate play? Safety alerts always; shift cues only while frames are fresh.
     * framesExpected = something on the watch is listening for frames (cockpit open, linked service, demo).
     * When nothing listens there is no way to know, and CueGate's age check is the only guard.
     */
    fun admitCue(kind: String, link: Link, framesExpected: Boolean): Boolean =
        !(isShiftCue(kind) && framesExpected && link == Link.LOST)

    fun criticalLabel(kind: String) = when (kind) { "critical" -> "OIL PRESSURE"; "knock" -> "KNOCK"; "heat" -> "ENGINE HOT"; else -> kind.uppercase(Locale.US) }
}

enum class Tone { WHITE, DIM, FAINT, YELLOW, AMBER, RED, GREEN, TEAL, ORANGE, CYAN }
enum class CockpitState { IDLE, APPROACH, READY, SHIFT, OVER_REV, POST, LINK_LOST, CRITICAL }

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
    /** active critical alert kind (already filtered to the last CRITICAL_SHOW_MS), or null */
    val critical: String?,
    val bookmarked: Boolean = false,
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
        val linkTone = when (i.link) { CockpitRules.Link.LIVE -> Tone.GREEN; CockpitRules.Link.LOST -> Tone.RED; else -> Tone.DIM }
        val badge = if (i.demo) "DEMO" else null
        val gear = gearLabel(i.gear)
        val rpm = rpmText(i.rpm)
        val bm = if (i.bookmarked) "BOOKMARKED" else null
        fun v(state: CockpitState, lit: Int, tone: Tone, alpha: Float = 1f, thick: Boolean = false, center: String = gear, centerTone: Tone = Tone.WHITE,
              prompt: Boolean = false, sub: String = rpm, subTone: Tone = Tone.DIM, label: String? = bm, labelTone: Tone = Tone.YELLOW) =
            CockpitView(state, n, lit, tone, alpha, thick, center, centerTone, prompt, if (i.ambient && state != CockpitState.LINK_LOST && state != CockpitState.CRITICAL) "" else sub, subTone, label, labelTone, linkTone, badge)

        if (i.link == CockpitRules.Link.LOST) return v(CockpitState.LINK_LOST, n, Tone.FAINT, 0.25f, center = "—", centerTone = Tone.DIM, sub = "LINK LOST", subTone = Tone.RED, label = "SHIFT CUES PAUSED", labelTone = Tone.DIM)
        i.critical?.let { k -> return v(CockpitState.CRITICAL, n, Tone.RED, thick = true, label = CockpitRules.criticalLabel(k), labelTone = Tone.RED, subTone = Tone.WHITE) }
        val prompt = ShiftLightCore.prompt(i.next).ifEmpty { "SHIFT" }
        return when (i.stage) {
            ShiftStage.SHIFT -> v(CockpitState.SHIFT, n, Tone.WHITE, thick = true, center = prompt, prompt = true, sub = "SHIFT NOW", subTone = Tone.WHITE)
            ShiftStage.OVER_REV -> v(CockpitState.OVER_REV, n, Tone.RED, thick = true, center = prompt, prompt = true, sub = "OVER-REV", subTone = Tone.RED)
            ShiftStage.READY -> v(CockpitState.READY, n, Tone.AMBER, sub = "${toGo(i.rpm, i.target) ?: 0} RPM", subTone = Tone.AMBER)
            ShiftStage.APPROACH -> v(CockpitState.APPROACH, max(rpmSegments(i.rpm, i.target), 1), Tone.WHITE,
                sub = toGo(i.rpm, i.target)?.let { "${String.format(Locale.US, "%,d", it)} TO SHIFT" } ?: rpm, subTone = Tone.WHITE)
            ShiftStage.POST -> v(CockpitState.POST, n, qualityTone(i.quality), alpha = 0.85f, label = bm ?: qualityText(i.quality).ifEmpty { null }, labelTone = qualityTone(i.quality))
            ShiftStage.OFF -> v(CockpitState.IDLE, rpmSegments(i.rpm, i.target), Tone.DIM, alpha = if (i.ambient) 0.6f else 0.9f)
        }
    }

    fun qualityText(q: String?): String = when (q) { "good" -> "ON THE LIGHT"; "ok" -> "A LITTLE LATE"; "late" -> "LATE SHIFT"; "early" -> "SHORT SHIFT"; else -> "" }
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
    /** watch minus phone clock estimate (ms), null before any frame */
    val skewMs: Long? get() = recent.minOrNull()
    /** Phone-clock time for a bookmark pressed at watch time t. */
    fun phoneTime(t: Long): Long { val s = skewMs ?: return t; return if (abs(s) > SKEW_FIX_MS) t - s else t }

    companion object { const val WINDOW = 40; const val SKEW_FIX_MS = 500L }
}
