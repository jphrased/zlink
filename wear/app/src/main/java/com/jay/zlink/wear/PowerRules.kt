package com.jay.zlink.wear

/**
 * What may be switched off on the watch without Jay noticing. Jan 1 drives (build 401): 11-14 % battery an hour, so a
 * 2.5 h drive took about a third of it. Pure, so it is unit-tested.
 */
object PowerRules {
    /**
     * The 50 Hz motion sensors. During a phone drive they only look for shifter movements, and with the car's rpm the
     * gear change is already known. Without a saved shifter calibration they then add nothing (2 movements for
     * 36 gear changes on one Jan 1 drive), so they rest. Phone-only drives keep them: there a throw helps confirm a shift.
     */
    fun motionNeeded(linked: Boolean, carRpm: Boolean, calibrated: Boolean) = !(linked && carRpm && !calibrated)

    /**
     * Two heart-rate readers ran side by side on every drive. The screen's own one rests while the background session's
     * sensor really delivers, and takes over again when that goes quiet.
     */
    fun screenHeartRateNeeded(sessionRunning: Boolean, now: Long, sessionHrAt: Long) = !sessionRunning || now - sessionHrAt > HR_QUIET_MS

    /**
     * Watch-only mode starts by itself when the phone doesn't answer, and it had no end: GPS, heart rate and motion ran
     * on after ZLink was closed. Off screen with nothing recording for this long = nobody is driving.
     */
    fun soloIdle(onScreen: Boolean, recording: Boolean, now: Long, lastBusyAt: Long) = !onScreen && !recording && now - lastBusyAt > SOLO_IDLE_MS

    const val HR_QUIET_MS = 20_000L
    const val SOLO_IDLE_MS = 10 * 60_000L
}
