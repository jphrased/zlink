package com.jay.zlink.wear

import android.content.Context
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.Wearable
import java.util.concurrent.Executors

/**
 * Sends finished solo trips to the phone over a ChannelClient stream (no 100 KB message limit).
 * The phone imports each one and answers /zlink/solo_trip_ack {id}; only then is it deleted here.
 */
object SoloSync {
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var busy = false

    fun trySync(context: Context) {
        val c = context.applicationContext
        if (busy) return
        val files = SoloTripStore.pending(c)
        SoloTripStore.refreshCount(c)
        if (files.isEmpty()) return
        busy = true
        Wearable.getCapabilityClient(c).getCapability("zlink_phone", CapabilityClient.FILTER_REACHABLE)
            .addOnSuccessListener { cap ->
                val node = cap.nodes.firstOrNull { it.isNearby } ?: cap.nodes.firstOrNull()
                if (node == null) { busy = false; return@addOnSuccessListener }
                val channels = Wearable.getChannelClient(c)
                var left = files.size
                files.forEach { f ->
                    channels.openChannel(node.id, "/zlink/solo_trip/${f.nameWithoutExtension}")
                        .continueWithTask { t -> channels.getOutputStream(t.result) }
                        .addOnSuccessListener { out ->
                            io.execute {
                                try { out.use { o -> f.inputStream().use { it.copyTo(o) } } } catch (_: Exception) {}
                                LiveState.syncNote.value = "Sent ${f.nameWithoutExtension.takeLast(5)} to phone"
                                if (--left == 0) busy = false
                            }
                        }
                        .addOnFailureListener { if (--left == 0) busy = false }
                }
            }
            .addOnFailureListener { busy = false }
    }

    fun onAck(context: Context, id: String) {
        SoloTripStore.delete(context, id)
        LiveState.syncNote.value = "Trip saved on phone"
    }
}
