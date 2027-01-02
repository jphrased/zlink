package com.jay.zlink.wear

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings

/**
 * When to come back after something (the music player, a notification) took the screen during a drive. No Android.
 * ZLink waits [BACK_MS], so there is time to glance at the song, then returns. Left again within [QUICK_MS] of coming
 * back, twice in a row: that is Jay choosing another app, so it stays away until they open ZLink or the next drive.
 */
class ReturnRule {
    private var leftAt: Long? = null
    private var broughtBackAt: Long? = null
    private var quickLeaves = 0
    var givenUp = false; private set

    /**
     * ZLink left the screen. Returns how long to wait before coming back, null = stay away.
     * [asleep] = the screen itself went dark (wrist down, always-on display off): nobody chose another app, so it doesn't count.
     */
    fun left(now: Long, asleep: Boolean = false): Long? {
        val back = broughtBackAt
        broughtBackAt = null
        if (back != null && !asleep) quickLeaves = if (now - back < QUICK_MS) quickLeaves + 1 else 0
        if (quickLeaves >= MAX_QUICK) givenUp = true
        if (givenUp) { leftAt = null; return null }
        leftAt = now
        return BACK_MS
    }

    /** Time to return? Only while still away; from here the next showing counts as ours. */
    fun due(): Boolean = leftAt != null

    /** ZLink is on screen again. [ours] = it was brought back, not opened by hand. */
    fun shown(now: Long, ours: Boolean) {
        leftAt = null
        if (ours) broughtBackAt = now else { broughtBackAt = null; quickLeaves = 0; givenUp = false }
    }

    fun newDrive() { leftAt = null; broughtBackAt = null; quickLeaves = 0; givenUp = false }

    companion object { const val BACK_MS = 4_000L; const val QUICK_MS = 20_000L; const val MAX_QUICK = 2 }
}

/**
 * Keeps the drive on the wrist: Wear OS lets the music player open itself over any app, and an app can't forbid that.
 * It can come back. Android only lets an app open itself from behind another one with "display over other apps"; without
 * that, the phone is asked to open ZLink on the watch (RemoteActivityHelper, as the calibration wizard does).
 */
object StayOnTop {
    private const val ANSWER_MS = 4_000L
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val rule = ReturnRule()
    private var drive: Long? = null
    private var asked = false
    private var back: Runnable? = null
    private var check: Runnable? = null

    /** A real drive is on the wrist: phone frames (also while the link is briefly lost) or a watch-only recording. */
    private fun driving() = !DemoDrive.running && (LiveState.link() != CockpitRules.Link.NONE || LiveState.solo.value.recording)

    private fun sameDrive() {
        val d = DriveSession.startedAt ?: LiveState.solo.value.startedAt.takeIf { LiveState.solo.value.recording }
        if (d != null && d != drive) { drive = d; rule.newDrive() }
    }

    fun onLeft(context: Context) {
        val c = context.applicationContext
        cancel()
        if (!driving()) return
        sameDrive()
        val wait = rule.left(System.currentTimeMillis(), asleep(c))
        if (wait == null) { SessionLog.add("screen", "covered again right after coming back: staying away until ZLink is opened"); return }
        returnIn(c, wait)
    }

    private fun returnIn(c: Context, wait: Long) {
        val r = Runnable {
            back = null
            if (!rule.due() || !driving() || LiveState.onScreen.value) return@Runnable
            // dark screen: coming back would light it up. Look again later; raising the wrist normally shows ZLink by itself
            if (asleep(c)) returnIn(c, ReturnRule.BACK_MS) else comeBack(c)
        }
        back = r
        main.postDelayed(r, wait)
    }

    private fun asleep(c: Context) = c.getSystemService(android.os.PowerManager::class.java)?.isInteractive == false

    fun onShown() {
        cancel()
        rule.shown(System.currentTimeMillis(), asked)
        if (asked) SessionLog.add("screen", "back on top by itself")
        asked = false
    }

    private fun cancel() { back?.let { main.removeCallbacks(it) }; back = null; check?.let { main.removeCallbacks(it) }; check = null }

    private fun comeBack(c: Context) {
        asked = true
        val how = if (Settings.canDrawOverlays(c)) {
            try {
                c.startActivity(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                "the watch"
            } catch (_: Exception) { "nobody (refused)" }
        } else { PhoneLink(c).askToOpen(); "the phone" }
        SessionLog.add("screen", "something covered the drive: return asked from $how")
        val r = Runnable {
            check = null
            if (!LiveState.onScreen.value) { asked = false; SessionLog.add("screen", "the return didn't work: ZLink is still behind") }
        }
        check = r
        main.postDelayed(r, ANSWER_MS)
    }
}
