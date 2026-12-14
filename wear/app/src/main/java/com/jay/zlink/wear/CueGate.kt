package com.jay.zlink.wear

/**
 * Plays each shift cue once (mirror of telemetry-core CueGate in packages/telemetry-core/src/coach.ts; a Jest
 * contract test checks the two). Each cue from the phone carries the phone's session id (sid), a sequence number
 * (seq) and the phone send time (t). Dropped: a seq not newer than the last one in the same session (duplicate or
 * out of order, e.g. replayed after a reconnect), and any cue older than CUE_MAX_AGE_MS (queued over a
 * Bluetooth gap: a late "shift now" is worse than none). Cues without a sid (older phone app) always pass.
 */
class CueGate(private val maxAgeMs: Long = ShiftLightConfig.CUE_MAX_AGE_MS) {
    private var sid: String? = null
    private var last = -1L
    /** why the last cue was dropped: "dup", "stale" or null */
    var lastDrop: String? = null; private set

    fun admit(sid: String?, seq: Long, t: Long, now: Long): Boolean {
        lastDrop = null
        if (sid.isNullOrEmpty()) return true
        if (sid != this.sid) { this.sid = sid; last = -1 }
        if (seq <= last) { lastDrop = "dup"; return false }
        last = seq
        if (now - t > maxAgeMs) { lastDrop = "stale"; return false }
        return true
    }
}
