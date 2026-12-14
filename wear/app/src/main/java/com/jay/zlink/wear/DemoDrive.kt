package com.jay.zlink.wear

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Parked Demo Drive: plays DemoScript through the real watch paths (frames into LiveState and DriveSession, cues
 * through HapticEngine.playJson = CueGate + link-lost rule + preset). Runs in a process-wide scope with the
 * background service in demo mode (Ongoing Activity), so it keeps buzzing with the wrist lowered or the display
 * off, and reopening the app returns to it. A real phone session takes over (stops the demo) as soon as its
 * first frame arrives.
 */
object DemoDrive {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var job: Job? = null
    val running get() = job?.isActive == true
    @Volatile var caption: String? = null; private set
    private var appCtx: Context? = null

    fun start(context: Context) {
        if (running) return
        val app = context.applicationContext
        appCtx = app
        val steps = DemoScript.build()
        val sid = "demo-${System.currentTimeMillis()}"
        LiveState.sessionEndedAt.value = System.currentTimeMillis() - 1
        WearBackgroundSessionService.startDemo(app)
        SessionLog.add("demo", "demo drive started (${steps.size * DemoScript.STEP_MS / 1000} s)")
        job = scope.launch {
            val t0 = System.currentTimeMillis()
            for (s in steps) {
                val wait = t0 + s.atMs - System.currentTimeMillis()
                if (wait > 0) delay(wait)
                val now = System.currentTimeMillis()
                caption = s.caption
                s.frame?.let { fr ->
                    val f = TelemetryFrame(
                        rpm = fr.rpm, gear = fr.gear, kph = fr.kph, oilC = 95.0, coolC = 88.0, iatC = 30.0, boostKpa = null, peakBoostKpa = null,
                        target = fr.target, pre = fr.target - ShiftLightConfig.READY_RPM, eff = "spirited", mode = LiveState.shiftMode.value, drive = "demo",
                        push = 0, imperial = true, receivedAt = now, sl = fr.out.stage.id, slFill = fr.out.fill, slNext = fr.out.nextGear, slQ = fr.out.quality,
                        t = now, sim = true,
                    )
                    LiveState.frame.value = f
                    LiveState.onFrameShiftLight(f)
                    DriveSession.onFrame(f)
                }
                for (c in s.cues) HapticEngine.playJson(app, DemoScript.cueJson(c, sid, t0 + c.sentAtMs))
            }
            finish(app, "demo drive complete")
        }
    }

    fun stop(why: String = "demo stopped") {
        if (!running) return
        job?.cancel()
        appCtx?.let { finish(it, why) }
    }

    private fun finish(context: Context, why: String) {
        job = null
        caption = null
        val now = System.currentTimeMillis()
        LiveState.sessionEndedAt.value = now
        LiveState.frame.value = null
        LiveState.shiftLight.value = ShiftLightView()
        DriveSession.end(now, why)
        WearBackgroundSessionService.stopDemo(context)
    }
}
