package com.jay.zlink.wear

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

// OLED palette: pure black, amber accents
private val Black = Color(0xFF000000)
private val Amber = Color(0xFFFFB300)
private val Red = Color(0xFFFF3B30)
private val Green = Color(0xFF22C55E)
private val Cyan = Color(0xFF22D3EE)
private val Dim = Color(0xFF8A93A3)
private val Card = Color(0xFF15181D)
private val Track = Color(0xFF1C2027)
private val Mono = FontFamily.Monospace

private const val RPM_MAX = 7500.0
private const val ARC_START = 135f
private const val ARC_SWEEP = 270f

@Composable
fun ZLinkWatchApp(vm: ZLinkWatchViewModel) {
    val s by vm.ui.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Black)) {
        when {
            s.ambient -> AmbientView(s)
            !s.unlocked -> GateScreen(s, vm)
            else -> Cockpit(s, vm)
        }
        if (s.cooldownLeftSec > 0 && !s.ambient) CooldownOverlay(s) { vm.dismissCooldown() }
    }
}

// ---------------------------------------------------------------- State A: the gate
@Composable
private fun GateScreen(s: WatchUi, vm: ZLinkWatchViewModel) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("ZLINK", color = Amber, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = 3.sp, fontFamily = Mono) }
            item {
                StatusLine(
                    when { !s.phoneChecked -> "Checking phone link…"; s.phoneName == null -> "✕ Not linked to a phone"; else -> "✓ Linked: ${s.phoneName}" },
                    if (s.phoneName == null) Red else Green,
                )
            }
            item {
                StatusLine(
                    when (s.phoneHasApp) { true -> "✓ ZLink installed on phone"; false -> "✕ ZLink not seen on phone (update the phone app)"; null -> "" },
                    if (s.phoneHasApp == true) Green else Red,
                )
            }
            item {
                val a = s.ack
                StatusLine(
                    when {
                        a == null -> "… Phone app: no reply yet"
                        a.session -> "✓ Phone app: session live"
                        else -> "✓ Phone app replied ${ago(s.now - a.at)}"
                    },
                    if (a == null) Dim else Green,
                )
            }
            item {
                Text(
                    if (s.ack == null) "Tap PING PHONE. If it never replies, open ZLink on the phone once."
                    else "Connect to the car or start the simulator in ZLink on the phone. This unlocks by itself.",
                    color = Dim, fontSize = 11.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
            item { BigButton("TEST BUZZ", "${modeLabel(s.shiftMode)} pattern", Amber) { vm.testBuzz() } }
            item { BigButton("PING PHONE", s.lastHeard?.let { "last heard ${ago(s.now - it)}" } ?: "wake the phone app", Cyan) { vm.ping() } }
            items(SHIFT_MODES.size) { i -> val (id, label) = SHIFT_MODES[i]; ModeCard(label, id == s.shiftMode) { vm.selectMode(id) } }
            if (s.heartRate != null) item { Text("♥ ${s.heartRate}", color = Red, fontSize = 13.sp, fontFamily = Mono) }
        }
    }
}

// ---------------------------------------------------------------- State B: unlocked cockpit
@Composable
private fun Cockpit(s: WatchUi, vm: ZLinkWatchViewModel) {
    val nav = rememberSwipeDismissableNavController()
    SwipeDismissableNavHost(navController = nav, startDestination = "shift") {
        composable("shift") { ShiftScreen(s, vm) { nav.navigate("thermal") } }
        composable("thermal") { ThermalScreen(s) }
    }
}

@Composable
private fun ShiftScreen(s: WatchUi, vm: ZLinkWatchViewModel, openThermal: () -> Unit) {
    val f = s.frame ?: return
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    Box(Modifier.fillMaxSize().background(Black)) {
        RpmRing(f, s.cue, s.now)
        Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
            ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                item {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("● ${shortName(s.phoneName)} LINKED", color = Green, fontSize = 9.sp, fontFamily = Mono, letterSpacing = 1.sp)
                        Text(gearText(f.gear), color = Color.White, fontSize = 64.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
                        Text("${f.rpm?.roundToInt() ?: "--"} RPM", color = Color.White, fontSize = 15.sp, fontFamily = Mono)
                        val eff = f.eff?.uppercase()
                        Text(
                            buildString {
                                append(modeLabel(s.shiftMode).substringBefore(" /"))
                                if (s.shiftMode == "auto" && eff != null) append(" → $eff")
                                f.target?.let { append(" · ${it.roundToInt()}") }
                            },
                            color = Amber, fontSize = 10.sp, fontFamily = Mono,
                        )
                        Text("${speedText(f)}   ♥ ${s.heartRate ?: "--"}", color = Dim, fontSize = 10.sp, fontFamily = Mono)
                    }
                }
                items(SHIFT_MODES.size) { i -> val (id, label) = SHIFT_MODES[i]; ModeCard(label, id == s.shiftMode) { vm.selectMode(id) } }
                item { BigButton("THERMAL & BOOST", "oil · coolant · IAT · boost", Cyan, openThermal) }
                item { BigButton("BOOKMARK", if (s.bookmarks > 0) "${s.bookmarks} this session · or double-press Back" else "or double-press Back", Color.White) { vm.bookmark() } }
            }
        }
    }
}

@Composable
private fun ThermalScreen(s: WatchUi) {
    val f = s.frame
    Box(Modifier.fillMaxSize().background(Black), contentAlignment = Alignment.Center) {
        if (f == null) { Text("No live data", color = Dim); return@Box }
        val imp = f.imperial
        val oilF = f.oilC?.let { it * 9 / 5 + 32 }
        val (oilTag, oilColor) = when {
            oilF == null -> "--" to Dim
            oilF < 175 -> "COLD" to Cyan
            oilF <= 235 -> "READY" to Green
            oilF <= 240 -> "WARM" to Amber
            else -> "HOT" to Red
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Metric("OIL", temp(f.oilC, imp), oilTag, oilColor)
                Metric("COOLANT", temp(f.coolC, imp), null, tempColor(f.coolC, 107.2))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Metric("IAT", temp(f.iatC, imp), null, tempColor(f.iatC, 57.2))
                Metric("BOOST", boost(f.boostKpa, imp), "pk ${boost(f.peakBoostKpa, imp)}", Amber)
            }
        }
    }
}

@Composable
private fun Metric(label: String, value: String, sub: String?, color: Color) {
    Column(
        Modifier.size(width = 84.dp, height = 66.dp).clip(RoundedCornerShape(14.dp)).background(Card).padding(6.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Text(label, color = Dim, fontSize = 9.sp, fontFamily = Mono, letterSpacing = 1.sp)
        Text(value, color = color, fontSize = 20.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
        if (sub != null) Text(sub, color = color, fontSize = 9.sp, fontFamily = Mono)
    }
}

@Composable
private fun RpmRing(f: TelemetryFrame, cue: Pair<String, Long>?, now: Long) {
    val rpm = f.rpm ?: 0.0
    val frac by animateFloatAsState((rpm / RPM_MAX).toFloat().coerceIn(0f, 1f), tween(180), label = "rpm")
    val target = f.target
    val warnAt = f.pre ?: target?.minus(800)
    val color = when {
        target == null -> Amber
        rpm >= target -> Red
        warnAt != null && rpm >= warnAt -> Amber
        else -> Green
    }
    val flash = cue != null && now - cue.second < 350
    val k = cue?.first
    val flashColor = if (k == "knock" || k == "heat" || k == "critical") Red else Amber
    Canvas(Modifier.fillMaxSize().padding(3.dp)) {
        val stroke = 10.dp.toPx()
        val inset = stroke / 2
        val arcSize = Size(size.width - stroke, size.height - stroke)
        val tl = Offset(inset, inset)
        drawArc(Track, ARC_START, ARC_SWEEP, false, tl, arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
        if (frac > 0f) drawArc(color, ARC_START, ARC_SWEEP * frac, false, tl, arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
        fun tick(r: Double, c: Color) {
            val a = Math.toRadians((ARC_START + ARC_SWEEP * (r / RPM_MAX).coerceIn(0.0, 1.0).toFloat()).toDouble())
            val r1 = size.minDimension / 2 - stroke * 1.7f
            val r2 = size.minDimension / 2
            drawLine(c, Offset(center.x + (r1 * cos(a)).toFloat(), center.y + (r1 * sin(a)).toFloat()),
                Offset(center.x + (r2 * cos(a)).toFloat(), center.y + (r2 * sin(a)).toFloat()), strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round)
        }
        f.pre?.let { tick(it, Amber) }
        target?.let { tick(it, Color.White) }
        if (flash) drawCircle(flashColor, radius = size.minDimension / 2 - inset, style = Stroke(stroke * 1.4f))
    }
}

// ---------------------------------------------------------------- overlays
@Composable
private fun CooldownOverlay(s: WatchUi, onDismiss: () -> Unit) {
    val frac = s.cooldownLeftSec / s.cooldownTotalSec.toFloat().coerceAtLeast(1f)
    Box(Modifier.fillMaxSize().background(Black).clickable(onClick = onDismiss), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize().padding(8.dp)) {
            val st = 10.dp.toPx()
            val sz = Size(size.width - st, size.height - st)
            drawArc(Track, -90f, 360f, false, Offset(st / 2, st / 2), sz, style = Stroke(st))
            drawArc(Cyan, -90f, 360f * frac, false, Offset(st / 2, st / 2), sz, style = Stroke(st, cap = StrokeCap.Round))
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("TURBO COOL-DOWN", color = Cyan, fontSize = 11.sp, fontFamily = Mono, letterSpacing = 1.sp)
            Text("${s.cooldownLeftSec}", color = Color.White, fontSize = 54.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
            Text("idle, then shut off · tap to hide", color = Dim, fontSize = 9.sp, fontFamily = Mono)
        }
    }
}

/** Wrist down: static, low-power, outline-only. Buzzes keep working in the background. */
@Composable
private fun AmbientView(s: WatchUi) {
    Box(Modifier.fillMaxSize().background(Black), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("ZLINK", color = Dim, fontSize = 12.sp, fontFamily = Mono, letterSpacing = 3.sp)
            Text(if (s.unlocked) gearText(s.frame?.gear) else "–", color = Color.White, fontSize = 48.sp, fontFamily = Mono)
            Text(modeLabel(s.shiftMode).substringBefore(" /"), color = Dim, fontSize = 11.sp, fontFamily = Mono)
            if (s.cooldownLeftSec > 0) Text("COOL-DOWN ${s.cooldownLeftSec}s", color = Color.White, fontSize = 11.sp, fontFamily = Mono)
        }
    }
}

// ---------------------------------------------------------------- pieces
@Composable
private fun StatusLine(text: String, color: Color) {
    if (text.isEmpty()) return
    Text(text, color = color, fontSize = 11.sp, fontFamily = Mono, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
}

@Composable
private fun BigButton(title: String, sub: String?, color: Color, onClick: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().height(52.dp).clip(RoundedCornerShape(26.dp)).background(Card).clickable(onClick = onClick).padding(horizontal = 14.dp),
        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, color = color, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
        if (sub != null) Text(sub, color = Dim, fontSize = 9.sp, maxLines = 1)
    }
}

@Composable
private fun ModeCard(label: String, selected: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(26.dp)
    Box(
        Modifier.fillMaxWidth().height(52.dp).clip(shape)
            .background(if (selected) Amber else Card)
            .border(1.dp, if (selected) Amber else Track, shape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = if (selected) Black else Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
    }
}

private fun modeLabel(id: String) = SHIFT_MODES.firstOrNull { it.first == id }?.second ?: id.uppercase()
private fun gearText(g: Int?) = when { g == null || g == 0 -> "N"; g < 0 -> "R"; else -> g.toString() }
private fun shortName(n: String?) = n?.split(' ')?.lastOrNull()?.uppercase()?.take(8) ?: "PHONE"
private fun speedText(f: TelemetryFrame) = f.kph?.let { if (f.imperial) "${(it * 0.621371).roundToInt()} MPH" else "${it.roundToInt()} KM/H" } ?: "-- MPH"
private fun temp(c: Double?, imp: Boolean) = c?.let { if (imp) "${(it * 9 / 5 + 32).roundToInt()}°" else "${it.roundToInt()}°" } ?: "--"
private fun tempColor(c: Double?, hotC: Double) = when { c == null -> Dim; c > hotC -> Red; else -> Color.White }
private fun boost(kpa: Double?, imp: Boolean) = kpa?.let { if (imp) "%.1f".format(it * 0.145038) else "%.2f".format(it / 100) } ?: "--"
private fun ago(ms: Long): String = when {
    ms < 60_000 -> "${(ms / 1000).coerceAtLeast(0)}s ago"
    ms < 3_600_000 -> "${ms / 60_000}m ago"
    else -> "${ms / 3_600_000}h ago"
}
