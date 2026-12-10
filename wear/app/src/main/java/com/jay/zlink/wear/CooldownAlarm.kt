package com.jay.zlink.wear

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock

/** Fires the gentle "cool-down done" buzz when the countdown ends, even if the watch app is closed. */
object CooldownAlarm {
    private fun pi(context: Context) = PendingIntent.getBroadcast(
        context, 7, Intent(context, CooldownReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun schedule(context: Context, sec: Int) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val at = SystemClock.elapsedRealtime() + sec * 1000L
        val exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi(context))
        else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi(context))
    }

    fun cancel(context: Context) {
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(pi(context))
        LiveState.cooldownUntil.value = 0L
    }
}

class CooldownReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        HapticEngine.play(context, "cooldownDone")
        LiveState.cooldownUntil.value = 0L
    }
}
