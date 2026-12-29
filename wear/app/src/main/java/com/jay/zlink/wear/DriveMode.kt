package com.jay.zlink.wear

/**
 * The driving mode picked on the phone (auto | daily | spirited | backroad | circuit | drag). The watch follows it and never
 * changes it. During a drive AUTO also says which shift points it is on: "auto-daily", "auto-spirited",
 * "auto-backroad". Not to be confused with the old watch buzz mode "spirited" (ShiftPoints).
 */
object DriveMode {
    private val NAMES = mapOf("auto" to "AUTO", "daily" to "DAILY", "spirited" to "SPIRITED", "backroad" to "BACKROAD", "circuit" to "CIRCUIT", "drag" to "DRAG")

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
