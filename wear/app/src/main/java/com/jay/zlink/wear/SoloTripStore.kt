package com.jay.zlink.wear

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * Solo trips recorded on the watch, one JSON-lines file each (files/solo/<id>.jsonl):
 *   line 1  {"meta":1,"id":..,"startedAt":..,"source":"watch","v":1}
 *   then    {"t":..,"lat":..,"lon":..,"alt":..,"kph":..,"brg":..,"hr":..}   ~1 Hz
 *           {"t":..,"bm":1}                                                bookmark
 *           {"t":..,"run":"0-60","sec":4.6}                                 timed run
 *   last    {"end":..}            written when the trip is finished; only finished trips sync
 * Plain files rather than Room: append-only, crash-safe line by line, and trivially streamed.
 */
object SoloTripStore {
    private fun dir(c: Context) = File(c.filesDir, "solo").apply { mkdirs() }

    fun begin(c: Context, t: Long): File {
        val f = File(dir(c), "$t.jsonl")
        f.appendText(JSONObject().put("meta", 1).put("id", t).put("startedAt", t).put("source", "watch").put("v", 1).toString() + "\n")
        return f
    }

    fun append(f: File, o: JSONObject) = f.appendText(o.toString() + "\n")

    fun finish(f: File, t: Long) {
        append(f, JSONObject().put("end", t))
        // drop trips too short to matter (under ~1 minute of points)
        if (f.readLines().size < 60) f.delete()
        refreshCount(f.parentFile!!)
    }

    /** Finished trips waiting to sync. */
    fun pending(c: Context): List<File> = dir(c).listFiles { x -> x.extension == "jsonl" }
        ?.filter { it.useLines { ls -> ls.lastOrNull()?.startsWith("{\"end\"") == true } }
        ?.sortedBy { it.name } ?: emptyList()

    fun delete(c: Context, id: String) { File(dir(c), "$id.jsonl").delete(); refreshCount(dir(c)) }

    fun refreshCount(c: Context) = refreshCount(dir(c))
    private fun refreshCount(d: File) {
        LiveState.pendingSync.value = d.listFiles { x -> x.extension == "jsonl" }?.count { f -> f.useLines { it.lastOrNull()?.startsWith("{\"end\"") == true } } ?: 0
    }
}
