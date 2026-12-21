package com.jay.zlink.wear

import org.json.JSONArray
import org.json.JSONObject

/**
 * Phone-guided shifter calibration (Jay 2026-12-20): the WATCH captures and saves, the PHONE guides and mirrors.
 * Same flow as Calibrate Shifter on the watch (HoldCapture, two passes, review); this only carries it over the link.
 *
 *   phone → watch  /zlink/calibrate {t, guided: true, sid}          open Calibrate Shifter in guided mode (or resume)
 *   phone → watch  /zlink/calib_cmd {sid, cmd}                      go | retry | skip | redo | save | cancel | ping
 *   watch → phone  /zlink/calib_state {sid, seq, phase, step, ...}  on every change + every 2 s while active
 *
 * The previous profile stays in use (on both devices) until the watch has saved the new one and says "saved" with
 * the new version; the phone also waits for the /zlink/gate_profile that carries it. No Android here: JVM-tested.
 */
object CalibRemote {
    const val STATE_PATH = "/zlink/calib_state"
    const val CMD_PATH = "/zlink/calib_cmd"
    const val HEARTBEAT_MS = 2_000L
    val COMMANDS = setOf("go", "retry", "skip", "redo", "save", "cancel", "ping")

    data class Cmd(val sid: String, val cmd: String)

    fun parseCmd(json: String?): Cmd? = try {
        val o = JSONObject(json ?: return null)
        val sid = o.optString("sid", ""); val cmd = o.optString("cmd", "")
        if (sid.isEmpty() || cmd !in COMMANDS) null else Cmd(sid, cmd)
    } catch (_: Exception) { null }

    /** guided request on /zlink/calibrate: the session id, or null for the plain "open Calibrate Shifter" ask */
    fun guidedSid(json: String?): String? = try {
        val o = JSONObject(json ?: return null)
        if (o.optBoolean("guided", false)) o.optString("sid", "").ifEmpty { null } else null
    } catch (_: Exception) { null }

    /**
     * Wizard phase for the phone: ready | capturing | accepted | failed | review | saved | cancelled | blocked.
     * done = captured steps as "key:pass" (e.g. "N:1", "3:2"), so the phone can tick its step list.
     */
    fun state(
        sid: String, seq: Int, phase: String, stepKey: String?, stepPass: Int?, stepLabel: String?, index: Int, total: Int,
        stage: String, progress: Float, message: String?, issues: List<String>, redo: List<String>, canSave: Boolean,
        done: List<String>, optional: Boolean, savedVersion: Int?, prevVersion: Int?, parked: Boolean, t: Long,
    ): JSONObject = JSONObject()
        .put("sid", sid).put("seq", seq).put("phase", phase)
        .put("step", if (stepKey == null) JSONObject.NULL else JSONObject().put("key", stepKey).put("pass", stepPass ?: 1).put("label", stepLabel ?: stepKey))
        .put("index", index).put("total", total).put("stage", stage).put("progress", Math.round(progress * 100) / 100.0)
        .put("message", message ?: JSONObject.NULL)
        .put("issues", JSONArray(issues)).put("redo", JSONArray(redo)).put("canSave", canSave)
        .put("done", JSONArray(done)).put("optional", optional)
        .put("savedVersion", savedVersion ?: JSONObject.NULL).put("prevVersion", prevVersion ?: JSONObject.NULL)
        .put("parked", parked).put("t", t)

    /** Throttle: send when anything but the progress changed, or the progress moved a tenth, or the heartbeat is due. */
    fun shouldSend(prevKey: String?, key: String, prevProgress: Float, progress: Float, lastSentAt: Long, now: Long): Boolean =
        prevKey != key || kotlin.math.abs(progress - prevProgress) >= 0.1f || now - lastSentAt >= HEARTBEAT_MS
}
