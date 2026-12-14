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
fun ZLinkWatchApp(vm: ZLinkWatchViewModel, enableDirectObd: () -> Unit = {}) {
    val s by vm.ui.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Black)) {
        val nav = rememberSwipeDismissableNavController()
        // the phone (or the "Calibrate shifter" notification) asked for calibration
        androidx.compose.runtime.LaunchedEffect(s.openCalib) { if (s.openCalib > 0L) nav.navigate("calib") }
        when {
            s.ambient -> AmbientView(s)
            else -> SwipeDismissableNavHost(navController = nav, startDestination = "home") {
                composable("home") {
                    when {
                        s.unlocked -> ShiftScreen(s, vm, { nav.navigate("thermal") }, { nav.navigate("settings") })
                        s.topology == Topology.WATCH_STANDALONE || s.topology == Topology.WATCH_DIRECT_OBD -> SoloScreen(s, vm) { nav.navigate("settings") }
                        else -> GateScreen(s, vm) { nav.navigate("settings") }
                    }
                }
                composable("thermal") { ThermalScreen(s) }
                composable("settings") { SettingsScreen(s, vm, { nav.navigate("calib") }, enableDirectObd, { nav.navigate("log") }) }
                composable("calib") { CalibrationScreen(s, vm) }
                composable("log") { SessionLogScreen(s) }
            }
        }
        if (s.cooldownLeftSec > 0 && !s.ambient) CooldownOverlay(s) { vm.dismissCooldown() }
        // v0.9 shift-light ring on top of whatever screen is showing (phone session, direct OBD or the preview)
        if (s.unlocked || s.directObd || ShiftLightPreview.running) ShiftLightOverlay(s.ambient)
    }
}

// ---------------------------------------------------------------- State A: the gate
@Composable
private fun GateScreen(s: WatchUi, vm: ZLinkWatchViewModel, openSettings: () -> Unit) {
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
            if (s.probing) item { StatusLine("Looking for the phone…", Amber) }
            else if (s.linkMode == "manual") item { StatusLine("MANUAL mode: pick what to do", Dim) }
            item { BigButton("TEST BUZZ", "${modeLabel(s.shiftMode)} pattern", Amber) { vm.testBuzz() } }
            item { BigButton("PING PHONE", s.lastHeard?.let { "last heard ${ago(s.now - it)}" } ?: "wake the phone app", Cyan) { vm.ping() } }
            if (s.linkMode == "manual") item { BigButton("START SOLO", if (s.locationAllowed) "record on the watch only" else "needs location permission", Color.White) { vm.startSolo() } }
            items(SHIFT_MODES.size) { i -> val (id, label) = SHIFT_MODES[i]; ModeCard(label, id == s.shiftMode) { vm.selectMode(id) } }
            item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · haptics ${s.intensity}", Dim, openSettings) }
            if (s.heartRate != null) item { Text("♥ ${s.heartRate}", color = Red, fontSize = 13.sp, fontFamily = Mono) }
        }
    }
}

// ---------------------------------------------------------------- State B: unlocked cockpit
@Composable
private fun ShiftScreen(s: WatchUi, vm: ZLinkWatchViewModel, openThermal: () -> Unit, openSettings: () -> Unit) {
    val f = s.frame ?: return
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    Box(Modifier.fillMaxSize().background(Black)) {
        RpmRing(f, s.cue, s.now)
        Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
            ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                item {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("● ${shortName(s.phoneName)} LINKED · ${Topology.label(s.topology)}", color = Green, fontSize = 8.sp, fontFamily = Mono, letterSpacing = 1.sp)
                        Text(if (f.rpm == null) "--" else gearText(f.gear), color = Color.White, fontSize = 64.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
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
                item { BigButton("MARK ISSUE", "logs rpm · gear · boost · or triple-press Back", Red) { vm.markIssue() } }
                if (showLaunch(s, f.kph)) item { LaunchCard(s, vm) }
                items(SHIFT_MODES.size) { i -> val (id, label) = SHIFT_MODES[i]; ModeCard(label, id == s.shiftMode) { vm.selectMode(id) } }
                item { BigButton("THERMAL & BOOST", "oil · coolant · IAT · boost", Cyan, openThermal) }
                item { BigButton("BOOKMARK", if (s.bookmarks > 0) "${s.bookmarks} this session · or double-press Back" else "or double-press Back", Color.White) { vm.bookmark() } }
                item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · haptics ${s.intensity}", Dim, openSettings) }
            }
        }
    }
}

// ---------------------------------------------------------------- Watch standalone (solo)
@Composable
private fun SoloScreen(s: WatchUi, vm: ZLinkWatchViewModel, openSettings: () -> Unit) {
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    val so = s.solo
    val imp = true // solo has no phone settings; mph like the car
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.clip(RoundedCornerShape(10.dp)).background(Card).padding(horizontal = 8.dp, vertical = 2.dp)) {
                        Text(Topology.label(s.topology), color = Amber, fontSize = 9.sp, fontFamily = Mono)
                    }
                    Text(so.kph?.let { "${(if (imp) it * 0.621371 else it).roundToInt()}" } ?: "--", color = Color.White, fontSize = 56.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
                    Text(if (so.gpsFix) "MPH (watch GPS)" else if (!s.locationAllowed) "allow location for GPS" else "waiting for GPS…", color = Dim, fontSize = 10.sp, fontFamily = Mono)
                    Text(
                        if (so.recording) "● REC ${mmss((s.now - so.startedAt) / 1000)} · ${"%.1f".format(so.distKm * 0.621371)} mi" else "Recording starts when you move",
                        color = if (so.recording) Red else Dim, fontSize = 10.sp, fontFamily = Mono,
                    )
                    s.wrist.let { w -> val tot = w.shifterMs + w.wheelMs + w.otherMs; if (tot > 60_000) Text("✋ shifter ${w.shifterMs / 1000}s (${w.shifterMs * 100 / tot}%) · wheel ${w.wheelMs / 1000}s (${w.wheelMs * 100 / tot}%)", color = Dim, fontSize = 9.sp, fontFamily = Mono) }
                    Text("♥ ${s.heartRate ?: "--"}   0-60 ${so.last060?.let { "%.1fs".format(it) } ?: "--"} (best ${so.best060?.let { "%.1f".format(it) } ?: "--"})", color = Dim, fontSize = 10.sp, fontFamily = Mono)
                    if (s.directObd) Text(
                        if (s.obdRpm != null) "OBD ${s.obdRpm.roundToInt()} RPM · ${s.obdKph?.let { (it * 0.621371).roundToInt() } ?: "--"} MPH" else s.obdStatus ?: "Direct OBD: starting…",
                        color = if (s.obdRpm != null) Green else Dim, fontSize = 9.sp, fontFamily = Mono, textAlign = TextAlign.Center,
                    )
                }
            }
            if (showLaunch(s, s.obdKph ?: so.kph) || (so.gpsFix && (s.obdKph ?: so.kph ?: 9.0) < 2)) item { LaunchCard(s, vm) }
            item { BigButton("BOOKMARK", if (so.bookmarks > 0) "${so.bookmarks} this trip · or double-press Back" else "or double-press Back", Color.White) { vm.bookmark() } }
            item { BigButton("RETRY PHONE LINK", s.syncNote ?: if (s.pendingSync > 0) "${s.pendingSync} trip(s) waiting to sync" else "phone out of range", Cyan) { vm.ping() } }
            if (so.recording) item { BigButton("END TRIP", "saves it; syncs when the phone is back", Red) { vm.endSolo() } }
            item { BigButton("TEST BUZZ", "${modeLabel(s.shiftMode)} pattern", Amber) { vm.testBuzz() } }
            item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · haptics ${s.intensity}", Dim, openSettings) }
        }
    }
}

@Composable
private fun SettingsScreen(s: WatchUi, vm: ZLinkWatchViewModel, openCalib: () -> Unit, enableDirectObd: () -> Unit, openLog: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("SETTINGS", color = Amber, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            item { StatusLine("Phone link", Dim) }
            item { ModeCard("AUTO", s.linkMode == "auto") { vm.setLinkMode("auto") } }
            item { ModeCard("MANUAL", s.linkMode == "manual") { vm.setLinkMode("manual") } }
            item { Text("Auto: unlocks with the phone, or goes solo after 5 s without it. Manual: stays on the gate until you choose.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { StatusLine("Shift buzz", Dim) }
            items(3) { i ->
                val (v, d) = listOf("standard" to "2 taps · 1 firm pulse", "strong" to "double pulse · long pulse", "triple" to "double pulse · triple pulse")[i]
                ModeCard("${v.uppercase()}  ·  $d", s.hapticPreset == v) { vm.setHapticPreset(v) }
            }
            val moving = (s.frame?.kph ?: 0.0) > 3.0
            item { BigButton("TEST ON WATCH", if (moving) "parked only" else "Get Ready, then Shift Now", if (moving) Dim else Amber) { if (!moving) vm.testPreset() } }
            item { Text("Shift cues always play at full strength. Over-rev keeps its own rapid buzz.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { StatusLine("Other buzzes", Dim) }
            items(3) { i -> val v = listOf("light", "medium", "strong")[i]; ModeCard(v.uppercase(), s.intensity == v) { vm.setIntensity(v) } }
            item { Text("Heat, knock and oil-pressure alerts never drop below 80 %.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { StatusLine("Drive screen", Dim) }
            item { ModeCard(if (s.keepScreenOn) "KEEP SCREEN ON: ON" else "KEEP SCREEN ON: OFF", s.keepScreenOn) { vm.setKeepScreenOn(!s.keepScreenOn) } }
            item { Text("On: the drive cockpit never dims or times out (uses more battery). Off: wrist down dims it; cues still buzz and the drive stays open.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { BigButton("SESSION LOG", s.lastCueOut?.let { "last cue played: $it" } ?: "activity, service, link, cues", Cyan, openLog) }
            item { StatusLine("Shift hand (right wrist)", Dim) }
            item { BigButton("CALIBRATE SHIFTER", if (s.gatesCalibrated) "confidence ${s.calibConfidence ?: 0}% · tap to redo" else "not set · every clean throw counts", Amber, openCalib) }
            s.calibWarn?.let { w -> item { StatusLine("LOW CONFIDENCE: $w", Red) } }
            if (s.gatesCalibrated) item { BigButton("CLEAR CALIBRATION", null, Dim) { vm.clearCalibration() } }
            s.calibNote?.let { n -> item { StatusLine(n, Green) } }
            item { StatusLine("Direct OBD-II (experimental)", Dim) }
            item { ModeCard(if (s.directObd) "DIRECT OBD: ON" else "DIRECT OBD: OFF", s.directObd) { if (s.directObd) vm.setDirectObd(false) else enableDirectObd() } }
            item { Text("Solo drives only. BLE adapters (Vgate, Veepeak BLE, vLinker BLE mode). Not the OBDLink MX+ (Classic Bluetooth). The phone must not be connected to the adapter at the same time.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            s.obdStatus?.let { st -> item { StatusLine(st, Dim) } }
            item { StatusLine("Shift light ring", Dim) }
            item { BigButton(if (ShiftLightPreview.running) "STOP PREVIEW" else "SHIFT LIGHT PREVIEW", "green · amber · red/white · over-rev · tint", Amber) { vm.toggleShiftPreview() } }
            items(3) { i -> val v = listOf("auto", "full", "night")[i]; ModeCard(if (v == "auto") "AUTO NIGHT-DIM" else v.uppercase(), s.ringBrightness == v) { vm.setRingBrightness(v) } }
            item { Text("Night dims the ring and swaps the white flash for red. Auto = night from 7 pm to 7 am. Wrist down shows a thin outline only.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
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
    Canvas(Modifier.fillMaxSize().padding(11.dp)) {
        val stroke = 9.dp.toPx()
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
private fun CalibrationScreen(s: WatchUi, vm: ZLinkWatchViewModel) {
    val list = rememberScalingLazyListState()
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { if (vm.ui.value.calibStep >= 0) vm.stopCalibration() } }
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("CALIBRATE SHIFTER", color = Amber, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            if (s.calibStep < 0) {
                item { Text("Parked, engine off, clutch in, seated as you drive. Rest your hand on the shift knob in each gate, tap CAPTURE and hold still 1.5 s: N, 1 to 6, R, then your hand on the wheel. A buzz confirms each one.", color = Dim, fontSize = 10.sp, textAlign = TextAlign.Center) }
                item { BigButton("START", "${GateCalibration.STEPS.size} positions", Green) { vm.startCalibration() } }
                s.calibNote?.let { n -> item { StatusLine(n, if (s.calibWarn != null) Amber else Green) } }
                s.calibWarn?.let { w -> item { StatusLine(w, Red) } }
            } else {
                val key = GateCalibration.STEPS[s.calibStep]
                item {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("${s.calibStep + 1} / ${GateCalibration.STEPS.size}", color = Dim, fontSize = 10.sp, fontFamily = Mono)
                        Text(when (key) { "WHEEL" -> "HAND ON WHEEL"; "N" -> "NEUTRAL"; "R" -> "REVERSE"; else -> key }, color = Color.White, fontSize = if (key == "WHEEL" || key == "N" || key == "R") 18.sp else 40.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
                    }
                }
                item { BigButton(if (s.calibCapturing) "HOLD STILL…" else "CAPTURE", if (s.calibCapturing) "1.5 s" else "then move to the next spot", if (s.calibCapturing) Amber else Green) { vm.captureStep() } }
                s.calibNote?.let { n -> item { StatusLine(n, Red) } }
                item { BigButton("CANCEL", null, Dim) { vm.stopCalibration() } }
            }
        }
    }
}

@Composable
private fun SessionLogScreen(s: WatchUi) {
    val list = rememberScalingLazyListState()
    val fmt = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US)
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("SESSION LOG", color = Amber, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            item { StatusLine("Cue in: ${s.lastCueIn ?: "none yet"}", Dim) }
            item { StatusLine("Cue played: ${s.lastCueOut ?: "none yet"}", Dim) }
            if (s.log.isEmpty()) item { StatusLine("Nothing logged yet", Dim) }
            items(s.log.size) { i ->
                val l = s.log[s.log.size - 1 - i]
                Text("${fmt.format(java.util.Date(l.t))} ${l.kind}: ${l.text}", color = if (l.kind == "cueDrop") Amber else Color.White, fontSize = 9.sp, fontFamily = Mono, modifier = Modifier.padding(vertical = 1.dp))
            }
            item { Text("Also sent to the phone: it shows in the trip's black-box report.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
        }
    }
}

private fun showLaunch(s: WatchUi, kph: Double?): Boolean {
    val l = s.launch
    if (l.phase == "armed") return true
    if ((l.phase == "result" || l.phase == "error") && s.now - l.at < 90_000) return true
    return s.shiftMode == "track" && (kph ?: 0.0) < 2
}

/** Track mode at a stop: ARM LAUNCH → 3-stage countdown → reaction, peak G, 1→2, 0–60. */
@Composable
private fun LaunchCard(s: WatchUi, vm: ZLinkWatchViewModel) {
    val l = s.launch
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Card).border(1.dp, Red, RoundedCornerShape(22.dp)).padding(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("ZLINK LAUNCH TIMER", color = Red, fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
        when (l.phase) {
            "armed" -> {
                val left = l.goAt - s.now
                Text(if (left > 1000) "READY" else if (left > 0) "SET" else "GO!", color = if (left > 0) Amber else Green, fontSize = 30.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
                Text(if (left > 0) "buzz · buzz · GO" else "measuring…", color = Dim, fontSize = 9.sp)
            }
            "result" -> {
                Text(l.t060?.let { "0-60  %.2f s".format(it) } ?: "0-60  --", color = Color.White, fontSize = 15.sp, fontFamily = Mono)
                Text("RT ${l.reactionMs?.let { "$it ms" } ?: "--"} · ${l.peakG?.let { "%.2f g".format(it) } ?: "-- g"} · 1→2 ${l.shift12Ms?.let { "$it ms" } ?: "--"}", color = Dim, fontSize = 9.sp, fontFamily = Mono)
                Text("ARM AGAIN", color = Amber, fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, modifier = Modifier.padding(top = 4.dp).clickable { vm.armLaunch() })
            }
            "error" -> {
                Text(l.error ?: "Couldn't arm", color = Amber, fontSize = 10.sp, textAlign = TextAlign.Center)
                Text("ARM LAUNCH", color = Amber, fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, modifier = Modifier.padding(top = 4.dp).clickable { vm.armLaunch() })
            }
            else -> Text("ARM LAUNCH", color = Amber, fontSize = 16.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, modifier = Modifier.padding(top = 4.dp).clickable { vm.armLaunch() })
        }
    }
}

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
private fun mmss(sec: Long) = "%d:%02d".format(sec / 60, sec % 60)
private fun ago(ms: Long): String = when {
    ms < 60_000 -> "${(ms / 1000).coerceAtLeast(0)}s ago"
    ms < 3_600_000 -> "${ms / 60_000}m ago"
    else -> "${ms / 3_600_000}h ago"
}
