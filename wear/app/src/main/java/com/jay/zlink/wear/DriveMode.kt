package com.jay.zlink.wear

/**
 * The driving mode Coach uses (auto | daily | spirited | backroad | circuit | drag). It can be picked on the phone or on the watch;
 * the last pick counts on both (ModePick). During a drive AUTO also says which shift points it is on: "auto-daily",
 * "auto-spirited", "auto-backroad". Not the old watch buzz mode "spirited" (ShiftPoints).
 */
object DriveMode {
    private val NAMES = linkedMapOf("auto" to "AUTO", "daily" to "DAILY", "spirited" to "SPIRITED", "backroad" to "BACKROAD", "circuit" to "CIRCUIT", "drag" to "DRAG")
    /** What the watch's picker offers, in the phone's order. */
    val ALL: List<String> = NAMES.keys.toList()

    /** The mode itself, without AUTO's current pick; null = not a phone driving mode (Demo Drive, older phone). */
    fun base(drive: String?): String? = drive?.substringBefore('-')?.takeIf { it in NAMES }

    /** "AUTO", "AUTO · BACKROAD", "CIRCUIT"; null when unknown. */
    fun label(drive: String?): String? {
        val b = base(drive) ?: return null
        val now = NAMES[drive!!.substringAfter('-', "")] ?: return NAMES[b]
        return "${NAMES[b]} · $now"
    }

    /** Launch timer at a stop: Circuit and Drag. null = the phone's mode is not known. */
    fun launches(drive: String?): Boolean? = base(drive)?.let { it == "circuit" || it == "drag" }
}

/**
 * A mode picked on the watch, until the phone has it too. The watch uses the pick at once, with or without the phone,
 * and keeps offering it on every handshake. Until the phone answers with the same mode, what the phone still says is old
 * news and must not undo the pick, unless the phone's own mode was changed after it. Times are in the phone's clock.
 */
class ModePick {
    data class Pick(val mode: String, val t: Long)
    var pending: Pick? = null; private set
    private var sentAt: Long? = null
    /** the phone app knows about watch picks (it says when its mode was changed); older ones ignore them */
    private var phoneAnswers = false

    @Synchronized fun pick(mode: String, t: Long) { pending = Pick(mode, t); sentAt = null }
    @Synchronized fun delivered(p: Pick, now: Long) { if (pending == p && sentAt == null) sentAt = now }

    /** The phone says its mode; [at] = when it was last changed there, [re] = the pick it answers. True = follow it. */
    @Synchronized fun phoneSays(mode: String, at: Long?, now: Long, re: Long? = null): Boolean {
        if (at != null) phoneAnswers = true
        val p = pending ?: return true
        val sent = sentAt
        val done = mode == p.mode || re == p.t || (at != null && at > p.t) || (!phoneAnswers && sent != null && now - sent > OLD_PHONE_MS)
        if (done) { pending = null; sentAt = null }
        return done
    }

    companion object { const val OLD_PHONE_MS = 5_000L }
}
