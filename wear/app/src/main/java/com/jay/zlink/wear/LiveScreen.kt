package com.jay.zlink.wear

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.material.Text
import kotlinx.coroutines.delay
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

// ZLink cockpit palette (same as the phone app)
private val Obsidian = Color(0xFF07090C)
private val Ikazuchi = Color(0xFFF5B800)
private val Crimson = Color(0xFFE5243B)
private val Emerald = Color(0xFF19C37D)
private val Cyan = Color(0xFF22D3EE)
private val Dim = Color(0xFF8A93A3)
private val Track = Color(0xFF1A1F27)

private const val RPM_MAX = 7500.0
private const val ARC_START = 135f // degrees, clockwise from 3 o'clock
private const val ARC_SWEEP = 270f

@Composable
fun LiveScreen() {
    val tile by LiveState.tile.collectAsStateWithLifecycle()
    val bpm by LiveState.heartRate.collectAsStateWithLifecycle()
    val cue by LiveState.cue.collectAsStateWithLifecycle()
    val heard by LiveState.lastHeard.collectAsStateWithLifecycle()
    val phone by LiveState.phoneName.collectAsStateWithLifecycle()
    val checked by LiveState.phoneChecked.collectAsStateWithLifecycle()

    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(250) } }

    val live = tile?.takeIf { now - it.receivedAt < 3000 }
    val flashOn = cue?.let { now - it.second < 400 } == true
    val flashColor = if (cue?.first == "knock" || cue?.first == "oilPressure") Crimson else Ikazuchi

    Box(Modifier.fillMaxSize().background(Obsidian), contentAlignment = Alignment.Center) {
        RpmRing(live, flashOn, flashColor)
        if (live == null) Waiting(bpm, heard, cue, now, phone, checked) else Gauges(live, bpm)
    }
}

@Composable
private fun RpmRing(t: Tile?, flash: Boolean, flashColor: Color) {
    val frac by animateFloatAsState(((t?.rpm ?: 0.0) / RPM_MAX).toFloat().coerceIn(0f, 1f), tween(220), label = "rpm")
    val target = t?.target
    val rpm = t?.rpm ?: 0.0
    val color = when {
        target == null -> Ikazuchi
        rpm >= target -> Crimson
        rpm >= target - 400 -> Emerald
        else -> Ikazuchi
    }
    Canvas(Modifier.fillMaxSize().padding(4.dp)) {
        val stroke = 9.dp.toPx()
        val inset = stroke / 2
        val arcSize = Size(size.width - stroke, size.height - stroke)
        val topLeft = Offset(inset, inset)
        drawArc(Track, ARC_START, ARC_SWEEP, false, topLeft, arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
        if (frac > 0f) drawArc(color, ARC_START, ARC_SWEEP * frac, false, topLeft, arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
        if (target != null) {
            // shift-target tick
            val a = Math.toRadians((ARC_START + ARC_SWEEP * (target / RPM_MAX).coerceIn(0.0, 1.0).toFloat()).toDouble())
            val r1 = size.minDimension / 2 - stroke * 1.6f
            val r2 = size.minDimension / 2
            val c = center
            drawLine(
                Color.White,
                Offset(c.x + (r1 * cos(a)).toFloat(), c.y + (r1 * sin(a)).toFloat()),
                Offset(c.x + (r2 * cos(a)).toFloat(), c.y + (r2 * sin(a)).toFloat()),
                strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round,
            )
        }
        if (flash) drawCircle(flashColor, radius = size.minDimension / 2 - inset, style = Stroke(stroke * 1.4f))
    }
}

@Composable
private fun Gauges(t: Tile, bpm: Int?) {
    val speed = t.kph?.let { if (t.imperial) it * 0.621371 else it }?.roundToInt()
    val oil = t.oilC?.let { if (t.imperial) it * 9 / 5 + 32 else it }?.roundToInt()
    val boost = t.boostKpa?.let { if (t.imperial) it * 0.145038 else it / 100 }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text(t.mode.uppercase(), color = Dim, fontSize = 10.sp, letterSpacing = 2.sp, fontFamily = FontFamily.Monospace)
        Text(
            t.gear?.toString() ?: "N",
            color = Color.White, fontSize = 60.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
        )
        Text(
            "${t.rpm?.roundToInt() ?: "--"} rpm",
            color = Dim, fontSize = 11.sp, fontFamily = FontFamily.Monospace,
        )
        Text(
            "${speed ?: "--"} ${if (t.imperial) "mph" else "km/h"}",
            color = Color.White, fontSize = 16.sp, fontFamily = FontFamily.Monospace,
        )
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Stat("OIL", oil?.let { "$it°" } ?: "--", if ((t.oilC ?: 0.0) < 80) Cyan else if ((t.oilC ?: 0.0) > 125) Crimson else Color.White)
            Stat("PUSH", "${t.push}", Ikazuchi)
            Stat("HR", bpm?.toString() ?: "--", Crimson)
        }
        if (boost != null) {
            Text(
                if (t.imperial) "%+.1f psi".format(boost) else "%+.2f bar".format(boost),
                color = Cyan, fontSize = 10.sp, fontFamily = FontFamily.Monospace,
            )
        }
    }
}

@Composable
private fun Stat(label: String, value: String, color: Color) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(38.dp)) {
        Text(label, color = Dim, fontSize = 8.sp, letterSpacing = 1.sp, fontFamily = FontFamily.Monospace)
        Text(value, color = color, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
    }
}

@Composable
private fun Waiting(bpm: Int?, heard: Long?, cue: Pair<String, Long>?, now: Long, phone: String?, checked: Boolean) {
    val context = LocalContext.current
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 26.dp)) {
        Text("ZLINK", color = Ikazuchi, fontSize = 18.sp, fontWeight = FontWeight.Bold, letterSpacing = 3.sp, fontFamily = FontFamily.Monospace)
        Spacer(Modifier.height(4.dp))
        Text(
            "Waiting for live data. Open ZLink on the phone, turn on Garage > Watch, then connect or start the simulator.",
            color = Dim, fontSize = 10.sp, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(4.dp))
        // Link diagnostics: 1) is the watch linked to a phone at all, 2) has ZLink on it sent anything
        Text(
            when { !checked -> "Checking phone link…"; phone == null -> "✕ Not linked to a phone"; else -> "✓ Linked: $phone" },
            color = if (phone == null) Crimson else Emerald, fontSize = 10.sp, fontFamily = FontFamily.Monospace, textAlign = TextAlign.Center,
        )
        val heardText = heard?.let { "✓ ZLink app: heard ${ago(now - it)}" } ?: "… ZLink app: nothing yet"
        Text(heardText, color = if (heard == null) Dim else Emerald, fontSize = 10.sp, fontFamily = FontFamily.Monospace, textAlign = TextAlign.Center)
        cue?.let { Text("Last buzz: ${it.first} ${ago(now - it.second)}", color = Dim, fontSize = 9.sp, fontFamily = FontFamily.Monospace) }
        if (bpm != null) Text("HR $bpm", color = Crimson, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
        Spacer(Modifier.height(6.dp))
        Box(
            Modifier.clip(RoundedCornerShape(50)).background(Track).clickable { Haptics.test(context) }.padding(horizontal = 14.dp, vertical = 6.dp),
        ) { Text("TEST BUZZ", color = Ikazuchi, fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace) }
    }
}

private fun ago(ms: Long): String = when {
    ms < 60_000 -> "${ms / 1000}s ago"
    ms < 3_600_000 -> "${ms / 60_000}m ago"
    else -> "${ms / 3_600_000}h ago"
}
