package com.jay.zlink.wear

/**
 * The drive currently on the wrist, independent of the cockpit screen: fed from wherever frames and cues arrive
 * (PhoneLink while the cockpit or the linked background service listens, the listener service for cues, the
 * Demo Drive), so dimming the display, going back to the watch face or reopening the app all keep the same drive.
 * When the drive ends (phone ended the session, or no frames for 2 minutes) it saves the parked recap and writes
 * the wrist-vs-OBD review to the session log, which reaches the phone's drive black box.
 */
object DriveSession {
    @Volatile private var tracker: DriveTracker? = null
    val active get() = tracker != null
    val startedAt get() = tracker?.startedAt

    @Synchronized fun onFrame(f: TelemetryFrame) {
        val tr = tracker ?: DriveTracker(f.receivedAt, f.sim).also {
            tracker = it
            it.calibrated = !f.sim && GateCalibration.profile() != null
            SessionLog.add("drive", if (f.sim) "demo drive on the wrist" else "drive on the wrist (${if (it.calibrated) "shifter calibrated v${GateCalibration.profile()?.version}" else "shifter not calibrated: ${GateCalibration.savedState()}"})", f.receivedAt)
        }
        tr.frame(f.receivedAt, f.gear, !f.sim && f.rpm != null)
        if (f.sl == ShiftStage.POST.id) tr.quality(f.receivedAt, f.slQ)
    }

    @Synchronized fun quality(t: Long, q: String?) { tracker?.quality(t, q) }
    @Synchronized fun wristThrow(t: Long, cand: String?, valid: Boolean) { tracker?.wristThrow(t, cand, valid) }
    @Synchronized fun bookmark() { tracker?.bookmark() }

    /** Ends the drive when the link says there is none any more. Safe to call often (VM ticker, service tick). */
    fun check(now: Long = System.currentTimeMillis()) {
        if (tracker != null && LiveState.link(now) == CockpitRules.Link.NONE) end(now, "drive over")
    }

    @Synchronized fun end(now: Long, why: String) {
        val tr = tracker ?: return
        tracker = null
        val recap = tr.end(now)
        SessionLog.add("drive", "$why: ${recap?.let { "${it.shifts} shifts, ${(it.durationMs / 1000)} s" } ?: "too short for a recap"}", now)
        if (tr.calibrated) {
            SessionLog.add("wrist", tr.agreement.summary(), now)
            // the cases worth reviewing (agreements are only counted); the phone keeps the last 20 lines per send
            tr.agreement.records.filter { it.kind != "agree" }.take(12).forEach { r -> SessionLog.add("wrist", WristAgreement.describe(r), r.t) }
        }
        if (recap != null) { LiveState.recap.value = recap; WatchPrefs.setRecapJson(recap.toJson()) }
    }

    fun loadRecap() { if (LiveState.recap.value == null) LiveState.recap.value = DriveRecap.fromJson(WatchPrefs.recapJson()) }
}
