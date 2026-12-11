package com.jay.zlink.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs the Kotlin shift light over packages/telemetry-core/fixtures/shift-light-vectors.txt, the same
 * lines the TypeScript ShiftLight produced (Jest keeps the file current). Every sample's stage, fill,
 * rpm-to-shift, seconds-to-shift, next gear, event and quality must match: the phone strip and the
 * watch ring can't disagree.
 */
class ShiftLightCoreTest {
    private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "app.json").exists() }
    private val lines = File(root, "packages/telemetry-core/fixtures/shift-light-vectors.txt").readLines().filter { it.isNotBlank() && !it.startsWith("#") }

    private fun d(s: String) = if (s.isEmpty()) null else s.toDouble()

    @Test fun matchesTheTypeScriptVectors() {
        assertTrue("vectors file has samples", lines.size > 500)
        val core = ShiftLightCore()
        val stages = HashSet<String>()
        lines.forEachIndexed { i, line ->
            val (inp, exp) = line.split("|")
            val a = inp.split(",")
            val e = exp.split(",")
            val o = core.feed(ShiftLightIn(t = a[0].toLong(), rpm = a[1].toDouble(), gear = d(a[2])?.toInt(), throttle = a[3].toDouble(), kph = a[4].toDouble(), target = d(a[5]), ageMs = a[6].toLong()))
            val at = "line ${i + 2}: $line"
            assertEquals(at, e[0], o.stage.id)
            assertEquals(at, e[1].toLong(), jsRound(o.fill * 1000))
            assertEquals(at, d(e[2]), o.rpmToShift?.toDouble())
            assertEquals(at, d(e[3]), o.secToShift)
            assertEquals(at, d(e[4])?.toInt(), o.nextGear)
            assertEquals(at, e[5].ifEmpty { null }, o.event?.id)
            assertEquals(at, e[6].ifEmpty { null }, o.quality)
            stages += o.stage.id
        }
        assertTrue("all stages exercised: $stages", stages.containsAll(listOf("approach", "ready", "shift", "overRev", "post")))
    }

    @Test fun promptAndSegments() {
        assertEquals("↑ 4TH", ShiftLightCore.prompt(4))
        assertEquals("↑ 2ND", ShiftLightCore.prompt(2))
        assertEquals(12, ShiftLightCore.litSegments(0.5, ShiftLightConfig.SEGMENTS_WATCH))
        assertEquals(0, ShiftLightCore.litSegments(-1.0, ShiftLightConfig.SEGMENTS_WATCH))
    }
}
