package com.jay.zlink.wear

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs the Kotlin WristAgreement over packages/telemetry-core/shared/wrist-agreement-vectors.json, the cases the
 * TypeScript WristAgreement produced (Jest checks the file is current): phone and watch record the same outcomes.
 */
class WristAgreementTest {
    private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "app.json").exists() }
    private val doc = JSONObject(File(root, "packages/telemetry-core/shared/wrist-agreement-vectors.json").readText())

    private fun JSONObject.intOrNull(k: String) = if (isNull(k)) null else getInt(k)
    private fun JSONObject.strOrNull(k: String) = if (isNull(k)) null else getString(k)
    private fun JSONObject.longOrNull(k: String) = if (isNull(k)) null else getLong(k)

    @Test fun windowsMatchTheTypeScript() {
        val c = doc.getJSONObject("config")
        assertEquals(WristAgreement.PRE_MS, c.getLong("preMs"))
        assertEquals(WristAgreement.POST_MS, c.getLong("postMs"))
    }

    @Test fun everyCaseMatchesTheTypeScriptRecords() {
        val cases = doc.getJSONArray("cases")
        assertTrue(cases.length() >= 6)
        val kinds = HashSet<String>()
        for (i in 0 until cases.length()) {
            val cs = cases.getJSONObject(i)
            val name = cs.getString("name")
            val a = WristAgreement()
            val evs = cs.getJSONArray("events")
            for (j in 0 until evs.length()) {
                val e: JSONArray = evs.getJSONArray(j)
                when (e.getString(0)) {
                    "gear" -> a.gear(e.getLong(1), if (e.isNull(2)) null else e.getInt(2))
                    "throw" -> a.wristThrow(e.getLong(1), if (e.isNull(2)) null else e.getString(2), e.getBoolean(3))
                    "invalidate" -> a.invalidate(e.getLong(1))
                    "finish" -> a.finish(e.getLong(1))
                }
            }
            val exp = cs.getJSONArray("expect")
            assertEquals("$name: record count", exp.length(), a.records.size)
            for (j in 0 until exp.length()) {
                val r = exp.getJSONObject(j)
                assertEquals("$name #$j", AgreementRecord(r.getLong("t"), r.getString("kind"), r.intOrNull("from"), r.intOrNull("to"), r.strOrNull("cand"), r.longOrNull("throwT")), a.records[j])
                kinds += r.getString("kind")
            }
            val st = cs.getJSONObject("stats")
            a.stats.forEach { (k, v) -> assertEquals("$name stats $k", st.getInt(k), v) }
        }
        assertEquals("every outcome is exercised", setOf("agree", "disagree", "uncertain", "missed", "falsePositive", "unverified"), kinds)
    }

    @Test fun reviewLinesNameWhatToLookAt() {
        assertEquals("3→4: wrist said 5", WristAgreement.describe(AgreementRecord(0, "disagree", 3, 4, "5", 0)))
        assertTrue(WristAgreement.describe(AgreementRecord(0, "falsePositive", null, null, null, 0)).contains("steering or reaching"))
    }
}
