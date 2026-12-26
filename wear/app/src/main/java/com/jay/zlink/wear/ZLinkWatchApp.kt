package com.jay.zlink.wear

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextStyle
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
import kotlin.math.roundToInt

// Palette shared with the phone and Studio (src/ui/theme.ts): near-black face, white tabular numerals, Z-yellow highlights.
private val Black = Color(0xFF050608)
private val ZYellow = Color(0xFFF5B800) // Ikazuchi yellow: highlights, primary actions
private val Amber = Color(0xFFFF9F1A)   // the shift ready window (distinct from Z-yellow highlights)
private val Red = Color(0xFFFF2A3C)
private val Green = Color(0xFF00E676)
private val Teal = Color(0xFF2DD4BF)
private val Cyan = Color(0xFF00E5FF)
private val Orange = Color(0xFFFF6A3D)
private val Ink = Color(0xFFEEF1F6)
private val Dim = Color(0xFFA3AAB6) // brighter than the old #8A93A3 for at-a-glance legibility
private val Faint = Color(0xFF4A515C)
private val Card = Color(0xFF12161C)
private val Track = Color(0xFF1C2128)
private val Mono = FontFamily.Monospace

/** Tabular numerals: digits keep their width, so 4,850 → 4,900 doesn't jitter. */
private val Tnum = TextStyle(fontFeatureSettings = "tnum")

private fun tone(t: Tone): Color = when (t) {
    Tone.WHITE -> Ink; Tone.DIM -> Dim; Tone.FAINT -> Faint; Tone.YELLOW -> ZYellow; Tone.AMBER -> Amber; Tone.RED -> Red
    Tone.GREEN -> Green; Tone.TEAL -> Teal; Tone.ORANGE -> Orange; Tone.CYAN -> Cyan
}

private const val ARC_START = 135f
private const val ARC_SWEEP = 270f

@Composable
fun ZLinkWatchApp(vm: ZLinkWatchViewModel, enableDirectObd: () -> Unit = {}) {
    val s by vm.ui.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Black)) {
        val nav = rememberSwipeDismissableNavController()
        // The wizard stays up while a calibration runs, also with the wrist down. The ambient view used to replace it, and
        // that threw the calibration away: a hand on the shifter IS a lowered wrist, so it ended after a few seconds.
        val showApp = !s.ambient || s.calib.active || s.openCalib > 0L
        // the phone (or the "Calibrate shifter" notification) asked for calibration
        androidx.compose.runtime.LaunchedEffect(s.openCalib) { if (s.openCalib > 0L) { vm.calibOpened(); nav.navigate("calib") { launchSingleTop = true } } }
        // ended on the phone, or driving: back to the cockpit instead of sitting on "Calibrate Shifter"
        androidx.compose.runtime.LaunchedEffect(s.closeCalib) {
            if (s.closeCalib > 0L && nav.currentDestination?.route == "calib") { SessionLog.add("screen", "calibration closed: back to the cockpit"); nav.popBackStack("home", false) }
        }
        // leaving the wizard (swipe / back) mid-calibration cancels it: the previous profile stays
        androidx.compose.runtime.DisposableEffect(nav) {
            var last: String? = null
            val l = androidx.navigation.NavController.OnDestinationChangedListener { _, d, _ ->
                if (last == "calib" && d.route != "calib" && vm.ui.value.calib.let { it.active && it.phase != "review" }) vm.calibCancel()
                last = d.route
            }
            nav.addOnDestinationChangedListener(l)
            onDispose { nav.removeOnDestinationChangedListener(l) }
        }
        when {
            showApp -> AppScreens(s, vm, nav, enableDirectObd)
            s.cockpit -> CockpitFace(s, ambient = true, onCenter = {}, onBookmark = {})
            else -> AmbientParked(s)
        }
        if (s.cooldownLeftSec > 0 && !s.ambient) CooldownOverlay(s) { vm.dismissCooldown() }
        // direct OBD on the solo screen keeps the plain shift-light ring; the cockpit draws its own
        if (!s.cockpit && s.directObd) ShiftLightOverlay(s.ambient)
    }
}

@Composable
private fun AppScreens(s: WatchUi, vm: ZLinkWatchViewModel, nav: androidx.navigation.NavHostController, enableDirectObd: () -> Unit) {
    SwipeDismissableNavHost(navController = nav, startDestination = "home") {
        composable("home") {
            when {
                s.cockpit -> CockpitFace(s, ambient = false, onCenter = { nav.navigate("drive") }, onBookmark = { vm.bookmark() })
                s.topology == Topology.WATCH_STANDALONE || s.topology == Topology.WATCH_DIRECT_OBD -> SoloScreen(s, vm) { nav.navigate("settings") }
                else -> ParkedScreen(s, vm, { vm.calibIntro(); nav.navigate("calib") }, { nav.navigate("haptics") }, { nav.navigate("settings") }, { nav.navigate("modes") })
            }
        }
        composable("drive") { DriveMenu(s, vm, { nav.navigate("thermal") }, { nav.navigate("settings") }, { nav.navigate("modes") }) }
        composable("thermal") { ThermalScreen(s) }
        composable("modes") { ShiftModeScreen(s, vm) { nav.popBackStack() } }
        composable("settings") { SettingsScreen(s, vm, enableDirectObd, { nav.navigate("log") }) }
        composable("haptics") { TestHapticsScreen(s, vm) }
        composable("calib") { CalibrationScreen(s, vm, { nav.navigate("profile") }) { nav.popBackStack() } }
        composable("profile") { ProfileScreen(s, vm, { nav.navigate("calib") }) }
        composable("log") { SessionLogScreen(s) }
    }
}

// ---------------------------------------------------------------- the wrist cockpit (one glance)
/**
 * Fixed layout on the round screen: segmented RPM ring on the perimeter (270°, open at the bottom), the gear big
 * in the centre, RPM (or RPM to shift) under it, one small link dot at the top, Bookmark at the bottom. Nothing
 * moves around between states; only colours and the two text lines change. Tap the centre for the drive menu.
 * Ambient (wrist down): thin ring outline and the gear only; the live state is back as soon as the wrist comes up.
 */
@Composable
private fun CockpitFace(s: WatchUi, ambient: Boolean, onCenter: () -> Unit, onBookmark: () -> Unit) {
    val sl by LiveState.shiftLight.collectAsStateWithLifecycle()
    val bmAt by LiveState.bookmarkAt.collectAsStateWithLifecycle()
    val bmPending by LiveState.bookmarkPending.collectAsStateWithLifecycle()
    val f = s.frame
    val rpmStale = f?.rpmStale == true
    val stage = if (s.now - sl.at > 3000 || rpmStale) ShiftStage.OFF else sl.stage
    val bookmark = when {
        bmPending && s.now - bmAt < CockpitRules.BOOKMARK_PENDING_SHOW_MS -> BookmarkMark.PENDING
        s.now - bmAt < CockpitRules.BOOKMARK_SHOW_MS -> BookmarkMark.SENT
        else -> BookmarkMark.NONE
    }
    val v = CockpitCore.view(CockpitIn(
        link = s.link, demo = s.demo, ambient = ambient, rpm = f?.rpm, gear = f?.gear, target = f?.target, stage = stage, fill = sl.fill,
        next = sl.next ?: f?.gear?.takeIf { it in 1..5 }?.plus(1), quality = sl.quality, critical = s.critical, bookmark = bookmark, rpmStale = rpmStale,
    ))
    val night = ringNight(s.ringBrightness)
    val dimK = (if (night) 0.55f else 1f) * (if (ambient) 0.6f else 1f)
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize().padding(3.dp)) {
            val stroke = (if (ambient) 3.dp else if (v.ringThick) 12.dp else 9.dp).toPx()
            val inset = stroke / 2
            val sz = Size(size.width - stroke, size.height - stroke)
            val tl = Offset(inset, inset)
            val n = v.segments
            val seg = ARC_SWEEP / n
            val gap = 2.4f
            val lit = tone(v.ringTone).copy(alpha = (v.ringAlpha * dimK).coerceIn(0f, 1f))
            for (k in 0 until n) {
                val on = k < v.lit
                if (ambient && !on) continue
                drawArc(if (on) lit else Track, ARC_START + k * seg + gap / 2, seg - gap, false, tl, sz, style = Stroke(stroke, cap = StrokeCap.Butt))
            }
            // shift target tick at the end of the sweep
            if (!ambient && f?.target != null) drawArc(Ink.copy(alpha = 0.8f * dimK), ARC_START + ARC_SWEEP - 1.2f, 1.2f, false, Offset(0f, 0f), Size(size.width, size.height), style = Stroke(3.dp.toPx()))
        }
        // top: one small link dot (+ DEMO)
        Row(Modifier.align(Alignment.TopCenter).padding(top = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(tone(v.linkTone).copy(alpha = if (ambient) 0.6f else 1f)))
            v.badge?.let { Text("  $it", color = ZYellow, fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, letterSpacing = 2.sp) }
            // the driving mode picked on the phone
            if (!ambient) DriveMode.label(s.driveMode)?.let { Text("  $it", color = Dim, fontSize = 10.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, maxLines = 1) }
        }
        Column(Modifier.clickable(enabled = !ambient, onClick = onCenter).padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(v.label ?: " ", color = tone(v.labelTone).copy(alpha = if (ambient) 0.7f else 1f), fontSize = if ((v.label?.length ?: 0) > 18) 9.sp else 12.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, letterSpacing = 1.sp, maxLines = 1)
            if (v.prompt) Text(v.center, color = Ink, fontSize = 46.sp, fontWeight = FontWeight.Black, style = Tnum, maxLines = 1)
            else Text(v.center, color = tone(v.centerTone).copy(alpha = if (ambient) 0.85f else 1f), fontSize = 84.sp, fontWeight = FontWeight.Bold, style = Tnum, maxLines = 1)
            Text(v.sub.ifEmpty { " " }, color = tone(v.subTone), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, style = Tnum, maxLines = 1)
        }
        if (!ambient) Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            // the face already says LINK LOST / SHIFT CUES PAUSED: no demo caption repeating it
            if (s.demo && v.state != CockpitState.LINK_LOST) s.demoCaption?.let { Text(it, color = Dim, fontSize = 9.sp, fontFamily = Mono, maxLines = 1) }
            Box(Modifier.clip(RoundedCornerShape(14.dp)).background(Card).clickable(onClick = onBookmark).padding(horizontal = 12.dp, vertical = 4.dp)) {
                Text(when (bookmark) { BookmarkMark.SENT -> "✓ SAVED"; BookmarkMark.PENDING -> "✓ ON WATCH"; else -> "BOOKMARK" }, color = ZYellow, fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
            }
        }
    }
}

/** Drive menu (tap the cockpit centre): Bookmark, Mark Issue, launch, modes, thermal, settings, stop demo. */
@Composable
private fun DriveMenu(s: WatchUi, vm: ZLinkWatchViewModel, openThermal: () -> Unit, openSettings: () -> Unit, openModes: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("DRIVE", color = ZYellow, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, letterSpacing = 2.sp) }
            if (s.demo) item { BigButton("STOP DEMO", "back to the parked view", Red) { vm.toggleDemo() } }
            item { BigButton("BOOKMARK", if (s.bookmarks > 0) "${s.bookmarks} this drive · or double-press Back" else "or double-press Back", ZYellow) { vm.bookmark() } }
            item { BigButton("MARK ISSUE", "logs rpm · gear · boost · or triple-press Back", Red) { vm.markIssue() } }
            if (showLaunch(s, s.frame?.kph)) item { LaunchCard(s, vm) }
            item { ModeButton(s, openModes) }
            item { BigButton("THERMAL & BOOST", "oil · coolant · IAT · boost", Cyan, openThermal) }
            item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · haptics ${s.intensity}", Dim, openSettings) }
            s.frame?.let { f -> item { Text("${speedText(f)}   ♥ ${s.heartRate ?: "--"}   ${Topology.label(s.topology)}", color = Dim, fontSize = 10.sp, style = Tnum, textAlign = TextAlign.Center) } }
        }
    }
}

/** With the phone: its driving mode. Without it: the watch's own shift mode. */
@Composable
private fun ModeButton(s: WatchUi, openModes: () -> Unit) {
    if (phoneLeads(s)) BigButton("DRIVE MODE", "${DriveMode.label(s.driveMode) ?: "follows phone"}${if (s.shiftMode == "stealth") " · buzzes muted" else " · set on phone"}", Amber, openModes)
    else BigButton("SHIFT MODE", modeLabel(s.shiftMode), Amber, openModes)
}

/** One mode picker shared by parked and drive menus. The phone's driving mode is shown, never changed, here. */
@Composable
private fun ShiftModeScreen(s: WatchUi, vm: ZLinkWatchViewModel, close: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (phoneLeads(s)) {
                item { Text("DRIVE MODE", color = ZYellow, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
                DriveMode.label(s.driveMode)?.let { m -> item { Text(m, color = Ink, fontSize = 18.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) } }
                item { Text("Change it on your phone and the watch follows.", color = Dim, fontSize = 10.sp, textAlign = TextAlign.Center) }
                items(LINKED_MODES.size) { i -> val (id, label) = LINKED_MODES[i]; ModeCard(label, (id == "stealth") == (s.shiftMode == "stealth")) { vm.selectMode(id); close() } }
                return@ScalingLazyColumn
            }
            item { Text("SHIFT MODE", color = ZYellow, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            items(SHIFT_MODES.size) { i -> val (id, label) = SHIFT_MODES[i]; ModeCard(label, id == s.shiftMode) { vm.selectMode(id); close() } }
        }
    }
}

// ---------------------------------------------------------------- parked view
@Composable
private fun ParkedScreen(s: WatchUi, vm: ZLinkWatchViewModel, openCalib: () -> Unit, openHaptics: () -> Unit, openSettings: () -> Unit, openModes: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(if (s.phoneName != null && s.ack != null) Green else if (s.phoneName != null) ZYellow else Red))
                    Text("  ZLINK", color = ZYellow, fontSize = 18.sp, fontWeight = FontWeight.Bold, letterSpacing = 3.sp, fontFamily = Mono)
                }
            }
            item {
                StatusLine(
                    when { !s.phoneChecked || s.probing -> "Checking phone link…"; s.phoneName == null -> "Not linked to a phone"; s.phoneHasApp == false -> "ZLink not seen on phone · update it"; s.ack?.session == true -> "${shortName(s.phoneName)} · session live"; s.ack != null -> "${shortName(s.phoneName)} · ready"; else -> "${shortName(s.phoneName)} · open ZLink on the phone" },
                    if (s.phoneName == null) Red else Dim,
                )
            }
            s.recap?.let { r -> item { RecapCard(r) { vm.dismissRecap() } } }
            // One phone-link action; sync progress remains visible and truthful.
            SoloStatus.line(s.pendingSync, s.syncNote)?.let { l -> item { StatusLine(l.text, if (l.waiting) Amber else Green) } }
            // the two parked tools first (Jay, 1.1 review), Calibrate Shifter directly under Test Haptics
            item { BigButton("TEST HAPTICS", "${s.hapticPreset.uppercase()} · Ready · Shift Now · Urgent", Amber) { openHaptics() } }
            item { BigButton("CALIBRATE SHIFTER", s.profileVersion?.let { v -> "v$v · ${CalibReview.scoreText(CalibReview.score(s.profileRows, s.profileRows.map { it.key }.toSet())).lowercase()}" } ?: if (s.gatesCalibrated) "older one-pass save · recalibrate" else "not set · parked, engine off", Ink, openCalib) }
            item { BigButton("DEMO DRIVE", "Ready · Shift Now · Post-Shift · Link Lost", ZYellow) { vm.toggleDemo() } }
            s.calibNote?.let { n -> item { StatusLine(n, Green) } }
            item { BigButton("PING PHONE", s.lastHeard?.let { "last heard ${ago(s.now - it)}" } ?: "wake phone / sync trips", Cyan) { vm.ping() } }
            if (s.linkMode == "manual") item { BigButton("START SOLO", if (s.locationAllowed) "record on the watch only" else "needs location permission", Ink) { vm.startSolo() } }
            item { ModeButton(s, openModes) }
            item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · other buzzes ${s.intensity}", Dim, openSettings) }
            if (s.heartRate != null) item { Text("♥ ${s.heartRate}", color = Red, fontSize = 13.sp, style = Tnum) }
        }
    }
}

/** Last drive: duration, shifts, one timestamped highlight when the data has one. Details live on the phone. */
@Composable
private fun RecapCard(r: DriveRecap, onDismiss: () -> Unit) {
    val fmt = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.getDefault())
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Card).border(1.dp, Track, RoundedCornerShape(22.dp)).clickable(onClick = onDismiss).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(if (r.demo) "LAST DEMO" else "LAST DRIVE", color = ZYellow, fontSize = 10.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, letterSpacing = 2.sp)
        Text("${mmss(r.durationMs / 1000)}  ·  ${r.shifts} shift${if (r.shifts == 1) "" else "s"}", color = Ink, fontSize = 18.sp, fontWeight = FontWeight.Bold, style = Tnum)
        r.highlight?.let { h -> Text("Best ${h.from}→${h.to} ${qualityLabel(h.quality)} · ${fmt.format(java.util.Date(h.t))}", color = qualityColor(h.quality), fontSize = 10.sp, textAlign = TextAlign.Center, style = Tnum) }
        if (r.wristChecked != null && r.wristChecked > 0) Text("Wrist matched ${r.wristAgree ?: 0} of ${r.wristChecked} gear changes", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center)
        if (r.bookmarks > 0) Text("${r.bookmarks} bookmark${if (r.bookmarks == 1) "" else "s"}", color = Dim, fontSize = 9.sp)
        Text(if (r.demo) "tap to clear" else "Full analysis: ZLink on the phone → Trips · tap to clear", color = Faint, fontSize = 8.sp, textAlign = TextAlign.Center)
    }
}

/** Parked Test Haptics: pick Standard or Strong, then feel Ready, Shift Now and Urgent (eyes closed, wrist lowered). */
@Composable
private fun TestHapticsScreen(s: WatchUi, vm: ZLinkWatchViewModel) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("TEST HAPTICS", color = ZYellow, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            item { Text(if (s.moving) "Parked only." else "Tap one, lower your wrist, and feel it. Each has its own rhythm, not just strength.", color = Dim, fontSize = 10.sp, textAlign = TextAlign.Center) }
            val presets = HapticSamples.OFFERED + (if (s.hapticPreset !in HapticSamples.OFFERED) listOf(s.hapticPreset) else emptyList())
            items(presets.size) { i -> val p = presets[i]; ModeCard(when (p) { "standard" -> "STANDARD"; "strong" -> "STRONG"; else -> p.uppercase() }, s.hapticPreset == p) { vm.setHapticPreset(p) } }
            items(HapticSamples.SAMPLES.size) { i ->
                val (label, kind) = HapticSamples.SAMPLES[i]
                val desc = when (kind) { "slReady" -> if (s.hapticPreset == "standard") "two short taps" else "double pulse"; "slShift" -> if (s.hapticPreset == "standard") "one firm pulse" else "one long pulse"; else -> "rapid burst (over-rev)" }
                BigButton(label, desc, if (s.moving) Faint else when (kind) { "slReady" -> Amber; "slShift" -> Ink; else -> Red }) { vm.testSample(kind) }
            }
            item { Text("Shift cues always play at full strength. Where the watch has no amplitude control, the rhythm still tells them apart.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
        }
    }
}

@Composable
private fun SettingsScreen(s: WatchUi, vm: ZLinkWatchViewModel, enableDirectObd: () -> Unit, openLog: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("SETTINGS", color = ZYellow, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            item { StatusLine("Phone link", Dim) }
            item { ModeCard("AUTO", s.linkMode == "auto") { vm.setLinkMode("auto") } }
            item { ModeCard("MANUAL", s.linkMode == "manual") { vm.setLinkMode("manual") } }
            item { Text("Auto: unlocks with the phone, or goes solo after 5 s without it. Manual: stays parked until you choose.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { StatusLine("Other buzzes", Dim) }
            items(3) { i -> val v = listOf("light", "medium", "strong")[i]; ModeCard(v.uppercase(), s.intensity == v) { vm.setIntensity(v) } }
            item { Text("Shift cues use the Test Haptics preset at full strength. Heat, knock and oil-pressure alerts never drop below 80 %.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { StatusLine("Drive screen", Dim) }
            item { ModeCard(if (s.keepScreenOn) "KEEP SCREEN ON: ON" else "KEEP SCREEN ON: OFF", s.keepScreenOn) { vm.setKeepScreenOn(!s.keepScreenOn) } }
            item { Text("On: the cockpit never times out (more battery). Off: wrist down dims it; cues still buzz and the drive stays open.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            item { BigButton("SESSION LOG", s.lastCueOut?.let { "last cue played: $it" } ?: "activity, service, link, cues, wrist", Cyan, openLog) }
            item { StatusLine("Ring brightness", Dim) }
            items(3) { i -> val v = listOf("auto", "full", "night")[i]; ModeCard(when (v) { "auto" -> "AUTO NIGHT-DIM"; "full" -> "FULL BRIGHT"; else -> "NIGHT" }, s.ringBrightness == v) { vm.setRingBrightness(v) } }
            item { StatusLine("Direct OBD-II (experimental)", Dim) }
            item { ModeCard(if (s.directObd) "DIRECT OBD: ON" else "DIRECT OBD: OFF", s.directObd) { if (s.directObd) vm.setDirectObd(false) else enableDirectObd() } }
            item { Text("Solo drives only. BLE adapters (Vgate, Veepeak BLE, vLinker BLE mode). Not the OBDLink MX+ (Classic Bluetooth). The phone must not be connected to the adapter at the same time.", color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) }
            s.obdStatus?.let { st -> item { StatusLine(st, Dim) } }
        }
    }
}

// ---------------------------------------------------------------- Calibrate Shifter (parked, two passes)
@Composable
private fun CalibrationScreen(s: WatchUi, vm: ZLinkWatchViewModel, openProfile: () -> Unit, close: () -> Unit) {
    val c = s.calib
    val list = rememberScalingLazyListState()
    Box(Modifier.fillMaxSize()) {
        if (c.phase == "capturing" || c.phase == "accepted") {
            Canvas(Modifier.fillMaxSize().padding(3.dp)) {
                val st = 8.dp.toPx()
                val sz = Size(size.width - st, size.height - st)
                drawArc(Track, -90f, 360f, false, Offset(st / 2, st / 2), sz, style = Stroke(st))
                drawArc(if (c.phase == "accepted") Green else ZYellow, -90f, 360f * c.holdProgress, false, Offset(st / 2, st / 2), sz, style = Stroke(st, cap = StrokeCap.Round))
            }
        }
        Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
            ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                item { Text("CALIBRATE SHIFTER", color = ZYellow, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
                if (c.guided) item { Text("GUIDED FROM YOUR PHONE", color = Dim, fontSize = 9.sp, fontFamily = Mono) }
                when (c.phase) {
                    "idle", "intro" -> {
                        item { Text("Parked, engine off, parking brake on. Sit as you drive, right hand on the knob.\n\nNeutral, then 1st to 6th, Reverse and hand-on-wheel (both optional), and the whole round a second time to check repeatability. For each gear: start in Neutral, tap GO, shift, then rest your hand on the knob and keep still about 1.5 s.", color = Dim, fontSize = 10.sp, textAlign = TextAlign.Center) }
                        c.message?.let { m -> item { StatusLine(m, Red) } }
                        item { BigButton("START", "about 3 minutes · your saved profile stays until you save", Green) { vm.calibStart() } }
                        if (s.profileVersion != null) item { BigButton("REVIEW SAVED PROFILE", "v${s.profileVersion} · redo one gear · reset", Ink, openProfile) }
                        s.calibNote?.let { n -> item { StatusLine(n, Green) } }
                    }
                    "pick" -> {
                        item { Text("PICK A GEAR", color = Ink, fontSize = 22.sp, fontWeight = FontWeight.Bold) }
                        item { Text("on your phone. Put the lever in that gear first, right hand on the knob, then tap it on the phone.", color = Dim, fontSize = 11.sp, textAlign = TextAlign.Center) }
                        c.message?.let { m -> item { StatusLine(m, Amber) } }
                        item { Text("${c.doneGears} of 7 done (Reverse is optional)", color = Green, fontSize = 10.sp, style = Tnum) }
                        item { BigButton("CANCEL", s.profileVersion?.let { "keeps profile v$it" } ?: "nothing is saved", Dim) { vm.calibCancel(); close() } }
                    }
                    "ready", "capturing", "accepted", "failed" -> {
                        val st = c.step
                        item {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(if (c.guided) "HOLD ${st?.pass ?: 1} OF 2" else "${if (c.singleGear) "REDO" else "PASS ${st?.pass ?: 1}"} · ${c.index + 1}/${c.total}", color = Dim, fontSize = 10.sp, style = Tnum)
                                Text(st?.label ?: "", color = Ink, fontSize = if (st?.needsMove == true) 40.sp else 20.sp, fontWeight = FontWeight.Bold, style = Tnum)
                                Text(
                                    when (c.phase) {
                                        "capturing" -> c.captureStage.uppercase()
                                        "accepted" -> c.message ?: ""
                                        "failed" -> ""
                                        else -> when (st?.key) {
                                            "N" -> "Hand on the knob in Neutral. Tap GO and keep still."
                                            "WHEEL" -> "Hand on the wheel where you hold it. Tap GO and keep still."
                                            else -> "Start in Neutral. Tap GO, shift into ${st?.label}, rest your hand on the knob."
                                        }
                                    },
                                    color = when (c.phase) { "accepted" -> Green; "capturing" -> ZYellow; else -> Dim }, fontSize = if (c.phase == "capturing") 13.sp else 10.sp, textAlign = TextAlign.Center,
                                )
                            }
                        }
                        if (c.phase == "failed") item { StatusLine(c.message ?: "Capture failed", Red) }
                        if (c.phase == "ready" && !c.guided) { c.message?.let { m -> item { StatusLine(m, Dim) } }; item { BigButton("GO", null, Green) { vm.calibGo() } } }
                        if (c.phase == "failed") item { BigButton("RETRY", "this step only", ZYellow) { vm.calibRetry() } }
                        if (c.optional && (c.phase == "ready" || c.phase == "failed")) item { BigButton("SKIP", "optional", Dim) { vm.calibSkip() } }
                        item { BigButton("CANCEL", s.profileVersion?.let { "keeps profile v$it" } ?: "nothing is saved", Dim) { vm.calibCancel(); close() } }
                    }
                    "review" -> {
                        val sc = c.score
                        item { Text(if (sc != null) CalibReview.scoreText(sc) else "NOT COMPLETE", color = if (sc == null) Red else if (sc.first == sc.second) Green else Ink, fontSize = 14.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, style = Tnum, textAlign = TextAlign.Center) }
                        if (sc != null) item { Text("Tap a gear for angle and timing", color = Faint, fontSize = 9.sp) }
                        items(c.rows.size) { i -> CalibRowLine(c.rows[i]) }
                        // incomplete: say what is missing (a complete review says it on the rows)
                        if (!c.canSave) items(c.issues.size) { i -> StatusLine(c.issues[i], Amber) }
                        if (c.canSave) item { BigButton("SAVE PROFILE", if (c.issues.isEmpty()) "every gear repeatable and distinct" else "flagged gears stay Unknown", Green) { vm.calibSave(); close() } }
                        if (c.redoGears.isNotEmpty()) item { BigButton("REDO FLAGGED", c.redoGears.joinToString(" ") { CalibIssue.name(it) } + " · straight through, two passes", ZYellow) { vm.calibRedoFlagged() } }
                        item { BigButton("CANCEL", s.profileVersion?.let { "keeps profile v$it" } ?: "nothing is saved", Dim) { vm.calibCancel(); close() } }
                    }
                }
            }
        }
    }
}

/** Saved profile: which gears are reliable, recalibrate one gear, reset. */
@Composable
private fun ProfileScreen(s: WatchUi, vm: ZLinkWatchViewModel, openCalib: () -> Unit) {
    val list = rememberScalingLazyListState()
    Scaffold(positionIndicator = { PositionIndicator(scalingLazyListState = list) }) {
        ScalingLazyColumn(state = list, modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item { Text("SHIFTER PROFILE", color = ZYellow, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono) }
            if (s.profileVersion == null) { item { StatusLine("No profile saved", Dim) }; return@ScalingLazyColumn }
            s.profileSummary?.let { t -> item { Text(t, color = Dim, fontSize = 9.sp, textAlign = TextAlign.Center) } }
            item { Text(CalibReview.scoreText(CalibReview.score(s.profileRows, s.profileRows.map { it.key }.toSet())), color = Ink, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, style = Tnum) }
            item { Text("Tap a gear for details or to redo just that one.", color = Faint, fontSize = 9.sp, textAlign = TextAlign.Center) }
            items(s.profileRows.size) { i -> val r = s.profileRows[i]; CalibRowLine(r, redo = if (r.key == "N" || s.moving) null else ({ vm.calibRedoGear(r.key); openCalib() })) }
            item { BigButton("RECALIBRATE ALL", "two passes · keeps this one until saved", ZYellow) { vm.calibStart(); openCalib() } }
            item { BigButton("RESET PROFILE", "wrist shifts become Unknown", Red) { vm.clearCalibration() } }
        }
    }
}

/**
 * One gear in the calibration review / saved profile: plain language first ("3RD · TOO SIMILAR TO 4TH",
 * "5TH · TRY AGAIN"); tap for angle and timing (and, on the saved profile, to redo just that gear).
 */
@Composable
private fun CalibRowLine(r: CalibRow, redo: (() -> Unit)? = null) {
    var open by androidx.compose.runtime.saveable.rememberSaveable(r.key) { androidx.compose.runtime.mutableStateOf(false) }
    val col = when (r.status) { "ok" -> Green; "ambiguous" -> Amber; else -> Red }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Card).clickable { open = !open }.padding(horizontal = 10.dp, vertical = 5.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(r.key, color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Bold, style = Tnum, modifier = Modifier.width(22.dp))
            Text(CalibReview.plain(r) ?: if (r.key == "N") "REFERENCE" else "RELIABLE", color = col, fontSize = 10.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
        }
        if (open) {
            Text(CalibReview.details(r), color = Dim, fontSize = 9.sp, style = Tnum)
            if (redo != null) Text("REDO THIS GEAR ›", color = ZYellow, fontSize = 10.sp, fontWeight = FontWeight.Bold, fontFamily = Mono, modifier = Modifier.clickable(onClick = redo).padding(top = 3.dp))
        }
    }
}

/** Wrist down, no drive: static and dark. Buzzes keep working. */
@Composable
private fun AmbientParked(s: WatchUi) {
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("ZLINK", color = Dim, fontSize = 12.sp, fontFamily = Mono, letterSpacing = 3.sp)
            Text((if (phoneLeads(s) && s.shiftMode != "stealth") DriveMode.label(s.driveMode) else null) ?: modeLabel(s.shiftMode).substringBefore(" /"), color = Faint, fontSize = 11.sp, fontFamily = Mono)
            if (s.cooldownLeftSec > 0) Text("COOL-DOWN ${s.cooldownLeftSec}s", color = Ink, fontSize = 11.sp, style = Tnum)
        }
    }
}

// ---------------------------------------------------------------- watch standalone (solo)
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
            if (!so.recording) item { BigButton("TEST BUZZ", "${modeLabel(s.shiftMode)} pattern", Amber) { vm.testBuzz() } }
            item { BigButton("SETTINGS", "${s.linkMode.uppercase()} · haptics ${s.intensity}", Dim, openSettings) }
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
        val oilLimF = CriticalWatch.oilLimit(f) * 9 / 5 + 32
        val (oilTag, oilColor) = when {
            oilF == null -> "--" to Dim
            oilF < 175 -> "COLD" to Cyan
            // HOT = over the phone's Garage oil limit (same as the critical face); WARM = the last 10 °F before it
            oilF <= oilLimF - 10 -> "READY" to Green
            oilF <= oilLimF -> "WARM" to Amber
            else -> "HOT" to Red
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Metric("OIL", temp(f.oilC, imp), oilTag, oilColor)
                Metric("COOLANT", temp(f.coolC, imp), null, tempColor(f.coolC, CriticalWatch.coolLimit(f)))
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
    val launchMode = (if (phoneLeads(s)) DriveMode.launches(s.driveMode) else null) ?: (s.shiftMode == "track")
    return launchMode && (kph ?: 0.0) < 2
}

/** Circuit or Drag on the phone (Track on a watch-only trip) at a stop: ARM LAUNCH → 3-stage countdown → reaction, peak G, 1→2, 0–60. */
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

/** A phone running ZLink is linked: its driving mode is the one that counts. */
private fun phoneLeads(s: WatchUi) = s.phoneName != null && s.phoneHasApp != false
private fun modeLabel(id: String) = SHIFT_MODES.firstOrNull { it.first == id }?.second ?: id.uppercase()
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
