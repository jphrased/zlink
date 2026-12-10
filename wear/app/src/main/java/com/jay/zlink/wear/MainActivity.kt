package com.jay.zlink.wear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private lateinit var link: PhoneLink
    private lateinit var hr: HeartRate
    private var pollJob: Job? = null

    private val askSensors = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) hr.start()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // it's a gauge: stay on while open
        link = PhoneLink(this)
        hr = HeartRate(this) { link.sendHeartRate(it) }
        setContent { LiveScreen() }
    }

    override fun onStart() {
        super.onStart()
        link.start()
        pollJob = lifecycleScope.launch { while (true) { delay(5000); link.poll() } }
        if (!hr.available) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.BODY_SENSORS) == PackageManager.PERMISSION_GRANTED) hr.start()
        else askSensors.launch(Manifest.permission.BODY_SENSORS)
    }

    override fun onStop() {
        pollJob?.cancel()
        hr.stop()
        link.stop()
        super.onStop()
    }
}
