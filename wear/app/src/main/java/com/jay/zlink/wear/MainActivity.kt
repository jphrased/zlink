package com.jay.zlink.wear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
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

    private val askSensors = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) vm.startHeartRate()
    }

    // Wrist down: the app stays on the always-on screen in a static low-power view; buzzes keep working.
    private val ambient = AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { LiveState.ambient.value = true }
        override fun onExitAmbient() { LiveState.ambient.value = false }
        override fun onUpdateAmbient() = Unit
    })

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambient)
        setContent { ZLinkWatchApp(vm) }
    }

    override fun onStart() {
        super.onStart()
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.BODY_SENSORS) == PackageManager.PERMISSION_GRANTED
        vm.onStart(granted)
        if (!granted) askSensors.launch(Manifest.permission.BODY_SENSORS)
    }

    override fun onStop() {
        vm.onStop()
        super.onStop()
    }

    /**
     * Hands-free bookmark while driving:
     *  - double-press Back (single press still goes back, ~0.4 s later)
     *  - any programmable stem button, on watches that hand them to apps
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (code == KeyEvent.KEYCODE_STEM_1 || code == KeyEvent.KEYCODE_STEM_2 || code == KeyEvent.KEYCODE_STEM_3) {
            if (event.action == KeyEvent.ACTION_UP && event.repeatCount == 0) vm.bookmark()
            return true
        }
        if (code == KeyEvent.KEYCODE_BACK && vm.ui.value.unlocked) {
            if (event.action == KeyEvent.ACTION_UP) {
                val p = pendingBack
                if (p != null) {
                    main.removeCallbacks(p); pendingBack = null
                    vm.bookmark()
                } else {
                    val r = Runnable { pendingBack = null; onBackPressedDispatcher.onBackPressed() }
                    pendingBack = r
                    main.postDelayed(r, 400)
                }
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }
}
