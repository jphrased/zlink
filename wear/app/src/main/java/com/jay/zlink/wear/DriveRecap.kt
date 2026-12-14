package com.jay.zlink.wear

import org.json.JSONObject

/** The best-rated shift of a drive (shift-light quality from the phone), with its time for the recap. */
data class ShiftHighlight(val t: Long, val from: Int, val to: Int, val quality: String)

/** Compact parked recap after a drive ends. Detailed analysis stays on the phone. */
data class DriveRecap(
    val startedAt: Long,
    val endedAt: Long,
    val shifts: Int,
    val highlight: ShiftHighlight?,
    val bookmarks: Int,
    /** wrist classifier vs OBD: agreed / gear changes it could be checked against (null = not checked) */
    val wristAgree: Int?,
    val wristChecked: Int?,
    val demo: Boolean,
) {
    val durationMs get() = endedAt - startedAt

    fun toJson(): String = JSONObject().put("startedAt", startedAt).put("endedAt", endedAt).put("shifts", shifts).put("bookmarks", bookmarks).put("demo", demo)
        .put("wristAgree", wristAgree ?: JSONObject.NULL).put("wristChecked", wristChecked ?: JSONObject.NULL)
        .put("highlight", highlight?.let { JSONObject().put("t", it.t).put("from", it.from).put("to", it.to).put("q", it.quality) } ?: JSONObject.NULL)
        .toString()

    companion object {
        fun fromJson(s: String?): DriveRecap? {
            if (s.isNullOrEmpty()) return null
            return try {
                val o = JSONObject(s)
                val h = if (o.isNull("highlight")) null else o.getJSONObject("highlight").let { ShiftHighlight(it.getLong("t"), it.getInt("from"), it.getInt("to"), it.getString("q")) }
                DriveRecap(o.getLong("startedAt"), o.getLong("endedAt"), o.getInt("shifts"), h, o.optInt("bookmarks"),
                    if (o.isNull("wristAgree")) null else o.getInt("wristAgree"), if (o.isNull("wristChecked")) null else o.getInt("wristChecked"), o.optBoolean("demo"))
            } catch (_: Exception) { null }
        }
    }
}

/**
 * Follows one drive on the watch (pure, JVM-tested): counts gear changes, pairs each with the shift-light
 * quality the phone sent (cue or frame, either may come first), keeps the wrist-vs-OBD agreement, and makes the
 * recap when the drive ends.
 */
class DriveTracker(val startedAt: Long, val demo: Boolean) {
    private var lastGear: Int? = null
    private var shifts = 0
    private var pending: Triple<Long, Int, Int>? = null
    private var pendingRated = false
    private var lastQ: Pair<Long, String>? = null
    private val rated = ArrayList<ShiftHighlight>()
    var bookmarks = 0; private set
    val agreement = WristAgreement()
    var calibrated = false

    /** Every frame: confirmed gear (null = neutral / unknown), and whether it is real OBD data (not sim/phone-only). */
    fun frame(t: Long, gear: Int?, validObd: Boolean) {
        if (calibrated) { if (validObd) agreement.gear(t, gear) else agreement.invalidate(t) }
        if (gear == null) return
        val lg = lastGear
        if (lg != null && gear != lg) {
            shifts++
            pending = Triple(t, lg, gear); pendingRated = false
            lastQ?.let { (qt, q) -> if (t - qt in 0..PAIR_MS) rate(q) }
        }
        lastGear = gear
    }

    /** Post-shift quality from the phone (slPost cue or a frame in the post stage). */
    fun quality(t: Long, q: String?) {
        if (q == null) return
        if (lastQ?.second == q && t - lastQ!!.first < PAIR_MS) return // the same post stage seen again in later frames
        lastQ = t to q
        pending?.let { (pt, _, _) -> if (t - pt in 0..PAIR_MS) rate(q) }
    }

    private fun rate(q: String) {
        val p = pending ?: return
        if (pendingRated) return
        pendingRated = true
        rated += ShiftHighlight(p.first, p.second, p.third, q)
    }

    fun wristThrow(t: Long, cand: String?, valid: Boolean) { if (calibrated) agreement.wristThrow(t, cand, valid) }
    fun bookmark() { bookmarks++ }

    /** The drive's recap, or null for a blip (under a minute with no shifts). */
    fun end(t: Long): DriveRecap? {
        agreement.finish(t)
        if (t - startedAt < MIN_DRIVE_MS && shifts == 0) return null
        val best = rated.filter { it.quality == "good" }.minByOrNull { it.t } ?: rated.filter { it.quality == "ok" }.minByOrNull { it.t }
        val checked = if (calibrated) agreement.verifiedChanges else null
        return DriveRecap(startedAt, t, shifts, best, bookmarks, if (calibrated) agreement.stats["agree"] else null, checked, demo)
    }

    companion object {
        const val PAIR_MS = 2_500L
        const val MIN_DRIVE_MS = 60_000L
    }
}
