package com.jay.zlink.wear

/** The six ways ZLink can be wired up (the phone decides the first four; the watch the last two). */
object Topology {
    const val FULL_TRIO = "FULL_TRIO"                 // phone + watch + OBD-II
    const val PHONE_OBD = "PHONE_OBD"                 // phone + OBD-II, no watch (never seen on the watch)
    const val PHONE_WATCH_FUSION = "PHONE_WATCH_FUSION" // phone + watch, no OBD-II
    const val PHONE_STANDALONE = "PHONE_STANDALONE"   // phone only (never seen on the watch)
    const val WATCH_STANDALONE = "WATCH_STANDALONE"   // watch alone: own GPS + HR, syncs later
    const val WATCH_DIRECT_OBD = "WATCH_DIRECT_OBD"   // watch + BLE OBD-II (experimental)
    const val GATE = "GATE"                           // probing, or manual mode waiting for you

    fun label(t: String) = when (t) {
        FULL_TRIO -> "PHONE + WATCH + OBD"
        PHONE_WATCH_FUSION -> "PHONE + WATCH"
        WATCH_STANDALONE -> "⌚ SOLO MODE (LTE/GPS)"
        WATCH_DIRECT_OBD -> "⌚ DIRECT OBD"
        PHONE_OBD, PHONE_STANDALONE -> "PHONE"
        else -> "LINKING…"
    }
}

/**
 * Gate / unlocked / solo decision, no Android (unit-tested):
 *  - linked: the phone answered a handshake or keepalive in the last 25 s (keepalive every 10 s)
 *  - unlocked (gate open): a telemetry frame from a live or simulated phone session in the last 3 s,
 *    received after the last session end
 *  - probing: the first 5 s after the watch app starts looking for the phone
 *  - auto mode, phone silent after the 5 s probe → WATCH_STANDALONE (solo recording)
 *  - manual mode stays on the GATE until you choose
 */
object LinkRules {
    const val LINK_TIMEOUT_MS = 25_000L
    const val PROBE_MS = 5_000L
    const val FRESH_MS = 3_000L

    data class Input(
        val now: Long,
        val ackAt: Long?, val ackTopology: String?,
        val frameReceivedAt: Long?, val sessionEndedAt: Long,
        val probeStartedAt: Long, val mode: String,
        val soloRunning: Boolean, val obdAt: Long,
    )
    data class Decision(val topology: String, val linked: Boolean, val probing: Boolean, val unlocked: Boolean, val obdLive: Boolean, val startSolo: Boolean)

    fun decide(i: Input): Decision {
        val linked = i.ackAt != null && i.now - i.ackAt < LINK_TIMEOUT_MS
        val unlocked = i.frameReceivedAt != null && i.now - i.frameReceivedAt < FRESH_MS && i.frameReceivedAt > i.sessionEndedAt
        val probing = !linked && i.now - i.probeStartedAt < PROBE_MS
        val obdLive = i.now - i.obdAt < FRESH_MS
        val topology = when {
            linked -> i.ackTopology?.ifEmpty { null } ?: Topology.PHONE_WATCH_FUSION
            i.soloRunning && obdLive -> Topology.WATCH_DIRECT_OBD
            i.soloRunning -> Topology.WATCH_STANDALONE
            i.mode == "auto" && !probing -> Topology.WATCH_STANDALONE
            else -> Topology.GATE
        }
        val startSolo = topology == Topology.WATCH_STANDALONE && !i.soloRunning && i.mode == "auto"
        return Decision(topology, linked, probing, unlocked, obdLive, startSolo)
    }
}
