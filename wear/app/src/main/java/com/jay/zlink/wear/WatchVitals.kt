package com.jay.zlink.wear

/**
 * Battery, power saving and freezes for the session log. On the Dec 26 evening drive the watch froze ("no numbers or
 * buzzes") after its battery got low, and nothing in the log could say whether the two belonged together.
 * Fed every 5 s by the background session; returns only what is worth a line. Pure, so it is unit-tested.
 */
class WatchVitals {
    private var lastPct: Int? = null
    private var lastSaver: Boolean? = null
    private var lastTick: Long? = null
    private var framesStopped = false

    /** elapsed: SystemClock.elapsedRealtime, which keeps counting while the watch sleeps. frameAgeMs: null = no frame yet. */
    fun tick(elapsed: Long, pct: Int?, saver: Boolean, onScreen: Boolean, frameAgeMs: Long?): List<String> {
        val out = mutableListOf<String>()
        lastTick?.let { val gap = elapsed - it; if (gap >= STALL_MS) out += "watch was frozen or asleep for ${gap / 1000} s (ZLink ${if (onScreen) "on screen" else "not on screen"}, battery ${text(pct, saver)})" }
        lastTick = elapsed
        val was = lastPct
        // the first reading, every 10 % on the way down, every 5 % once it is low
        val step = if (pct != null && pct <= LOW_PCT) 5 else 10
        if (pct != null && (was == null || was - pct >= step || pct - was >= 10 || (was > LOW_PCT && pct <= LOW_PCT)) || lastSaver != null && saver != lastSaver) {
            out += "battery ${text(pct, saver)}"
            lastPct = pct
        }
        lastSaver = saver
        val stopped = frameAgeMs != null && frameAgeMs >= FRAMES_MS
        if (stopped != framesStopped) {
            framesStopped = stopped
            out += if (stopped) "no numbers from the phone for ${frameAgeMs!! / 1000} s (battery ${text(pct, saver)})" else "numbers from the phone are back"
        }
        return out
    }

    private fun text(pct: Int?, saver: Boolean) = "${pct?.let { "$it %" } ?: "unknown"}, power saving ${if (saver) "ON" else "off"}"

    companion object {
        const val STALL_MS = 12_000L // the 5 s tick came this late
        const val FRAMES_MS = 8_000L // frames normally come ~4 times a second
        const val LOW_PCT = 20
    }
}
