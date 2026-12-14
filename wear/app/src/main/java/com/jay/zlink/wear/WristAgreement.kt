package com.jay.zlink.wear

/**
 * Wrist classifier vs OBD gear, for post-drive review: a line-for-line port of
 * packages/telemetry-core/src/wristAgreement.ts (both run shared/wrist-agreement-vectors.json).
 *
 *   agree / disagree / uncertain   a confirmed gear change with a throw that named the new gear / another gear / Unknown
 *   missed                         a confirmed gear change with no throw
 *   falsePositive                  a throw with no gear change around it (steering, reaching)
 *   unverified                     a throw while no valid OBD gear was available
 *
 * Records only: never changes the gear shown or any shift cue.
 */
data class AgreementRecord(val t: Long, val kind: String, val from: Int?, val to: Int?, val cand: String?, val throwT: Long?)

class WristAgreement {
    private var lastGear: Int? = null
    private val throws = ArrayList<Pair<Long, String?>>()
    private val changes = ArrayList<Triple<Long, Int, Int>>()
    val records = ArrayList<AgreementRecord>()
    val stats = linkedMapOf("agree" to 0, "disagree" to 0, "uncertain" to 0, "missed" to 0, "falsePositive" to 0, "unverified" to 0)

    fun wristThrow(t: Long, cand: String?, valid: Boolean) {
        tick(t)
        if (!valid) { emit(AgreementRecord(t, "unverified", null, null, cand, t)); return }
        throws.add(t to cand)
    }

    fun gear(t: Long, g: Int?) {
        tick(t)
        if (g == null) return
        val lg = lastGear
        if (lg != null && g != lg) changes.add(Triple(t, lg, g))
        lastGear = g
    }

    fun invalidate(t: Long) { tick(t); lastGear = null }

    fun tick(now: Long) {
        while (changes.isNotEmpty() && now - changes[0].first > POST_MS) {
            val ch = changes.removeAt(0)
            var best = -1
            var bestD = Long.MAX_VALUE
            for (i in throws.indices) {
                val d = throws[i].first - ch.first
                if (d >= -PRE_MS && d <= POST_MS && Math.abs(d) < bestD) { best = i; bestD = Math.abs(d) }
            }
            if (best < 0) { emit(AgreementRecord(ch.first, "missed", ch.second, ch.third, null, null)); continue }
            val th = throws.removeAt(best)
            val kind = if (th.second == null) "uncertain" else if (th.second == ch.third.toString()) "agree" else "disagree"
            emit(AgreementRecord(ch.first, kind, ch.second, ch.third, th.second, th.first))
        }
        while (throws.isNotEmpty() && now - throws[0].first > PRE_MS + POST_MS) {
            val th = throws.removeAt(0)
            emit(AgreementRecord(th.first, "falsePositive", null, null, th.second, th.first))
        }
    }

    fun finish(now: Long) = tick(now + PRE_MS + POST_MS + 1)

    fun summary(): String =
        "wrist vs OBD: ${stats["agree"]} agree · ${stats["disagree"]} disagree · ${stats["uncertain"]} unknown · ${stats["missed"]} missed · ${stats["falsePositive"]} false · ${stats["unverified"]} unverified"

    /** Settled shifts that had a valid OBD gear change (for the recap: "wrist matched 12 of 14"). */
    val verifiedChanges get() = stats["agree"]!! + stats["disagree"]!! + stats["uncertain"]!! + stats["missed"]!!

    private fun emit(r: AgreementRecord) { records.add(r); stats[r.kind] = stats.getValue(r.kind) + 1 }

    companion object {
        const val PRE_MS = 1500L
        const val POST_MS = 1000L

        /** One black-box line per record worth reviewing (agreements are only counted). */
        fun describe(r: AgreementRecord): String = when (r.kind) {
            "disagree" -> "${r.from}→${r.to}: wrist said ${r.cand}"
            "uncertain" -> "${r.from}→${r.to}: wrist Unknown"
            "missed" -> "${r.from}→${r.to}: no wrist throw (missed)"
            "falsePositive" -> "throw with no gear change${r.cand?.let { " (looked like $it)" } ?: ""}: steering or reaching?"
            "unverified" -> "throw${r.cand?.let { " → $it" } ?: ""} with no valid OBD gear"
            else -> "${r.from}→${r.to}: agree"
        }
    }
}
