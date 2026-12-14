package com.jay.zlink.wear

/**
 * Watch session log (for "the watch app closed when I lowered my wrist"): activity lifecycle, ambient,
 * service start/stop and why, phone link changes, last cue received and last cue played. Kept in memory
 * (last 120 lines), shown on the watch (Settings → Session log) and sent to the phone, where it lands in the
 * drive black box report. Pure (no Android) so it can be unit-tested.
 */
data class LogLine(val t: Long, val kind: String, val text: String)

object SessionLog {
    private const val MAX = 120
    private val lines = ArrayDeque<LogLine>()
    private var sentUpTo = 0L
    @Volatile var lastCueReceived: String? = null; private set
    @Volatile var lastCuePlayed: String? = null; private set

    @Synchronized fun add(kind: String, text: String, t: Long = System.currentTimeMillis()) {
        // collapse an exact repeat within 2 s (ambient flicker, duplicate lifecycle calls)
        lines.lastOrNull()?.let { if (it.kind == kind && it.text == text && t - it.t < 2000) return }
        lines.addLast(LogLine(t, kind, text))
        while (lines.size > MAX) lines.removeFirst()
    }

    fun cueReceived(kind: String, seq: Long?, ageMs: Long?, t: Long = System.currentTimeMillis()) {
        lastCueReceived = "$kind${seq?.let { " #$it" } ?: ""}${ageMs?.let { " (${it} ms after the phone sent it)" } ?: ""}"
        add("cueIn", lastCueReceived!!, t)
    }
    fun cueDropped(kind: String, why: String, t: Long = System.currentTimeMillis()) = add("cueDrop", "$kind dropped: $why", t)
    fun cuePlayed(kind: String, t: Long = System.currentTimeMillis()) { lastCuePlayed = kind; add("cueOut", kind, t) }

    @Synchronized fun recent(n: Int = 12): List<LogLine> = lines.toList().takeLast(n)

    /** Lines not yet sent to the phone (and marks them sent). */
    @Synchronized fun takeUnsent(): List<LogLine> {
        val out = lines.filter { it.t > sentUpTo }
        if (out.isNotEmpty()) sentUpTo = out.last().t
        return out
    }

    @Synchronized fun clear() { lines.clear(); sentUpTo = 0L; lastCueReceived = null; lastCuePlayed = null }
}
