package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Watch side of the phone ↔ watch contract (the Jest suite checks the same from the phone side):
 * same applicationId, and every /zlink path the watch sends or listens for exists on the phone.
 */
class BridgeContractTest {
    private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "app.json").exists() }
    private fun read(p: String) = File(root, p).readText()
    private fun tree(p: String, ext: String) = File(root, p).walkTopDown().filter { it.isFile && it.name.endsWith(ext) }.joinToString("\n") { it.readText() }

    private val wear = tree("wear/app/src/main/java", ".kt")
    private val phone = tree("modules/zlink-wear/android/src/main/java", ".kt") + "\n" + tree("src", ".ts")

    @Test fun sameApplicationId() {
        val phoneId = Regex("\"package\"\\s*:\\s*\"([^\"]+)\"").find(read("app.json"))!!.groupValues[1]
        val wearId = Regex("applicationId\\s*=\\s*\"([^\"]+)\"").find(read("wear/app/build.gradle.kts"))!!.groupValues[1]
        assertEquals("com.jay.zlink", phoneId)
        assertEquals(phoneId, wearId)
    }

    @Test fun everyPathTheWatchSendsIsHandledByThePhone() {
        val sent = Regex("send\\(\"(/zlink/[a-z_]+)\"").findAll(wear).map { it.groupValues[1] }.toSet()
        assertTrue("watch sends: $sent", sent.containsAll(listOf("/zlink/handshake", "/zlink/set_shift_mode", "/zlink/bookmark_event", "/zlink/driver_biometrics")))
        sent.forEach { p -> assertTrue("$p has no handler on the phone", phone.contains("'$p'") || phone.contains("\"$p\"")) }
    }

    @Test fun everyPathTheWatchListensForIsSentByThePhone() {
        val heard = Regex("\"(/zlink/[a-z_]+)\"\\s*->").findAll(wear).map { it.groupValues[1] }.toSet()
        assertTrue(heard.contains("/zlink/telemetry_frame"))
        heard.forEach { p -> assertTrue("$p is never sent by the phone", phone.contains("'$p'") || phone.contains("\"$p\"")) }
    }

    @Test fun soloTripChannelPrefixMatches() {
        assertTrue(wear.contains("\"/zlink/solo_trip/\${"))
        assertTrue(read("modules/zlink-wear/android/src/main/AndroidManifest.xml").contains("android:pathPrefix=\"/zlink/solo_trip/\""))
    }
}
