package com.jay.zlink.wear

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService

/** Woken by Play services for /zlink/cue even when the ZLink watch app isn't open. */
class CueListenerService : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        LiveState.lastHeard.value = System.currentTimeMillis()
        if (event.path.startsWith("/zlink/cue")) Haptics.play(this, String(event.data, Charsets.UTF_8))
    }
}
