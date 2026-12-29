package com.jay.zlink.wear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.content.Intent
import android.view.KeyEvent
import android.view.WindowManager
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.content.ContextCompat
import androidx.wear.ambient.AmbientLifecycleObserver

class MainActivity : ComponentActivity() {
    private val vm: ZLinkWatchViewModel by viewModels()
    private val main = Handler(Looper.getMainLooper())
    private var pendingBack: Runnable? = null
    private var backPresses = 0

    private val askPerms = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        if (res[Manifest.permission.BODY_SENSORS] == true) vm.startHeartRate()
        if (res[Manifest.permission.ACCESS_FINE_LOCATION] == true) vm.locationAllowed = true
        // also with a permission refused: an update waiting on the watch was never offered while one was missing
        offerUpdate()
    }

    // Wrist down: the app stays on the always-on screen in a static low-power view; buzzes keep working.
    private val ambient = AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { LiveState.ambient.value = true; SessionLog.add("screen", "wrist down: ambient (cues keep working)") }
        override fun onExitAmbient() { LiveState.ambient.value = false; SessionLog.add("screen", "wrist up: interactive") }
        override fun onUpdateAmbient() = Unit
    })

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambient)
        WatchPrefs.init(this) // before handleIntent: the phone can start this app cold, straight into calibration
        SessionLog.add("activity", if (savedInstanceState == null) "opened" else "recreated (restored state)")
        handleIntent(intent)
        // Calibrating keeps it on too: with the hand on the shifter nobody touches the watch, and it used to time out.
        // Keep the screen on only while the live drive cockpit is showing (and the setting is on): the drive view
        // never times out to the watch face mid-drive. Off on the gate, in settings, and when the drive ends.
        lifecycleScope.launch {
            vm.ui.collect { s ->
                val want = (s.cockpit && s.keepScreenOn) || s.calib.active
                if (want != screenOn) {
                    screenOn = want
                    if (want) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    SessionLog.add("screen", if (want) if (s.calib.active) "keep-screen-on: on (calibrating)" else "keep-screen-on: on (drive cockpit)" else "keep-screen-on: off")
                }
            }
        }
        // an update that arrives while the app is open is offered right away, not at the next opening
        lifecycleScope.launch { LiveState.updateReady.collect { if (it > 0 && LiveState.onScreen.value) offerUpdate() } }
        setContent { ZLinkWatchApp(vm) }
    }

    override fun onStart() {
        super.onStart()
        SessionLog.add("activity", "on screen")
        LiveState.onScreen.value = true
        StayOnTop.onShown()
        WakeNotice.clear(this)
        WatchPrefs.init(this)
        val granted = has(Manifest.permission.BODY_SENSORS)
        vm.locationAllowed = has(Manifest.permission.ACCESS_FINE_LOCATION)
        vm.onStart(granted)
        // heart rate, watch GPS for solo trips, and the solo-mode notification
        val want = buildList {
            if (!granted) add(Manifest.permission.BODY_SENSORS)
            if (!vm.locationAllowed) { add(Manifest.permission.ACCESS_FINE_LOCATION); add(Manifest.permission.ACCESS_COARSE_LOCATION) }
            if (android.os.Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (want.isNotEmpty()) askPerms.launch(want.toTypedArray())
        else offerUpdate()
    }

    /** A newer watch app pushed by the phone: Android asks before installing. Never mid-drive or mid-calibration. */
    private fun offerUpdate() { val s = vm.ui.value; if (!s.cockpit && !s.calib.active) WatchUpdate.maybePrompt(this) }

    private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
    private var screenOn = false

    /** Re-opened from the Ongoing Activity / notification while running: same drive, maybe straight to calibration. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        SessionLog.add("activity", "brought back to the front")
        handleIntent(intent)
    }
    private fun handleIntent(i: Intent?) {
        val fromPhone = i?.data?.takeIf { it.scheme == "zlinkwatch" && it.host == "calibrate" }
        if (fromPhone == null && i?.getBooleanExtra(EXTRA_CALIBRATE, false) != true) return
        fromPhone?.getQueryParameter("sid")?.takeIf { it.isNotEmpty() }?.let { LiveState.calibGuidedSid.value = it }
        setIntent(Intent(this, MainActivity::class.java)) // handled once: a recreated screen must not start over
        WakeNotice.clearCalibrate(this)
        WakeNotice.wakeScreen(this)
        vm.requestCalibration()
    }

    override fun onStop() {
        SessionLog.add("activity", if (isFinishing) "closed (finishing)" else "left the screen (watch face / other app)")
        LiveState.onScreen.value = false
        vm.onStop()
        // closed with Back or a swipe is a choice; covered by the music player or a notification isn't
        if (!isFinishing && !isChangingConfigurations) StayOnTop.onLeft(this)
        super.onStop()
    }

    /** A notification or panel drawn over the cockpit without closing it: logged, so the next drive shows which it was. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (vm.ui.value.cockpit && LiveState.onScreen.value) SessionLog.add("screen", if (hasFocus) "in front" else "something opened over the cockpit")
    }

    override fun onDestroy() {
        SessionLog.add("activity", if (isChangingConfigurations) "recreating" else "destroyed")
        super.onDestroy()
    }

    companion object { const val EXTRA_CALIBRATE = "calibrate" }

    /**
     * Hands-free bookmark while driving:
     *  - double-press Back (single press still goes back, ~0.4 s later)
     *  - triple-press Back: MARK ISSUE (drive black box mark with rpm / gear / boost on the phone)
     *  - any programmable stem button, on watches that hand them to apps
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (code == KeyEvent.KEYCODE_STEM_1 || code == KeyEvent.KEYCODE_STEM_2 || code == KeyEvent.KEYCODE_STEM_3) {
            if (event.action == KeyEvent.ACTION_UP && event.repeatCount == 0) vm.bookmark()
            return true
        }
        val st = vm.ui.value
        if (code == KeyEvent.KEYCODE_BACK && (st.cockpit || st.topology == Topology.WATCH_STANDALONE)) {
            if (event.action == KeyEvent.ACTION_UP) {
                // presses less than 0.4 s apart are counted: 1 = back, 2 = bookmark, 3 = mark issue (drive black box)
                backPresses++
                pendingBack?.let { main.removeCallbacks(it) }
                val n = backPresses
                val r = Runnable {
                    pendingBack = null; backPresses = 0
                    when {
                        n >= 3 -> vm.markIssue()
                        n == 2 -> vm.bookmark()
                        else -> onBackPressedDispatcher.onBackPressed()
                    }
                }
                pendingBack = r
                main.postDelayed(r, 400)
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }
}
