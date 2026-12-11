package com.jay.zlink.wear

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.material.Text
import java.util.Calendar

private val SlGreen = Color(0xFF22C55E)
private val SlAmber = Color(0xFFF5B800) // Ikazuchi / Z yellow
private val SlRed = Color(0xFFFF2A3C)
private val SlTeal = Color(0xFF2DD4BF)
private val SlOrange = Color(0xFFFF6A3D)
private val SlCyan = Color(0xFF22D3EE)
private val SlOff = Color(0xFF1C2027)

/** Post-shift tint by quality: good teal, ok amber, late (over-rev / slow) orange-red, early (before the light) cyan. */
fun qualityColor(q: String?): Color = when (q) { "good" -> SlTeal; "ok" -> SlAmber; "late" -> SlOrange; "early" -> SlCyan; else -> SlTeal }
fun qualityLabel(q: String?): String = when (q) { "good" -> "ON THE LIGHT"; "ok" -> "A LITTLE LATE"; "late" -> "LATE SHIFT"; "early" -> "SHORT SHIFT"; else -> "" }

/** Night-dim: the pref, or "auto" between 7 pm and 7 am. */
fun ringNight(pref: String = WatchPrefs.ringBrightness(), hour: Int = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)): Boolean =
    pref == "night" || (pref == "auto" && (hour >= 19 || hour < 7))

/**
 * Perimeter shift-light ring: 24 bezel segments that fill in pairs from 6 o'clock up to 12 (green), turn solid
 * amber at Get Ready, flash red/white with a big "↑ 4TH" on Shift, pulse rapid red on Over-rev, and tint by
 * shift quality for one second after the new gear locks. Ambient (wrist down): a thin, static outline only.
 * Draws nothing and takes no touches when the light is off.
 */
@Composable
fun ShiftLightOverlay(ambient: Boolean) {
    val v by LiveState.shiftLight.collectAsStateWithLifecycle()
    val stale = System.currentTimeMillis() - v.at > 3000 && v.stage != ShiftStage.OFF
    val stage = if (stale) ShiftStage.OFF else v.stage
    if (stage == ShiftStage.OFF) return
    val night = ringNight()
    val dimK = if (night) 0.45f else 1f
    val tr = rememberInfiniteTransition(label = "sl")
    val flash by tr.animateFloat(0f, 1f, infiniteRepeatable(tween(200, easing = LinearEasing), RepeatMode.Restart), label = "flash")
    val pulse by tr.animateFloat(0.25f, 1f, infiniteRepeatable(tween(90, easing = LinearEasing), RepeatMode.Reverse), label = "pulse")
    val n = ShiftLightConfig.SEGMENTS_WATCH

    val (ring, lit) = when (stage) {
        ShiftStage.APPROACH -> SlGreen to ShiftLightCore.litSegments(v.fill, n)
        ShiftStage.READY -> SlAmber to n
        ShiftStage.SHIFT -> (if (ambient) SlRed else if (flash < 0.5f || night) SlRed else Color.White) to n
        ShiftStage.OVER_REV -> SlRed.copy(alpha = if (ambient) 1f else pulse) to n
        ShiftStage.POST -> qualityColor(v.quality) to n
        else -> SlOff to 0
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        if (!ambient && (stage == ShiftStage.SHIFT || stage == ShiftStage.OVER_REV)) {
            val bg = if (stage == ShiftStage.OVER_REV) SlRed.copy(alpha = 0.55f * pulse * dimK) else if (flash < 0.5f) SlRed.copy(alpha = 0.6f * dimK) else (if (night) SlRed.copy(alpha = 0.25f) else Color.White.copy(alpha = 0.85f))
            Box(Modifier.fillMaxSize().background(bg))
        }
        Canvas(Modifier.fillMaxSize().padding(1.dp)) {
            val stroke = (if (ambient) 2.dp else 8.dp).toPx()
            val inset = stroke / 2
            val sz = Size(size.width - stroke, size.height - stroke)
            val tl = Offset(inset, inset)
            val seg = 360f / n
            val gap = 2.2f
            // segment i: pairs from the bottom (90° in Compose = 6 o'clock) up both sides to the top
            for (k in 0 until n) {
                val side = if (k % 2 == 0) 1 else -1
                val step = k / 2
                val start = 90f + side * (step * seg) - (if (side < 0) seg else 0f)
                val on = k < lit
                if (ambient && !on) continue
                val c = if (on) ring.copy(alpha = ring.alpha * dimK * (if (ambient) 0.5f else 1f)) else SlOff
                drawArc(c, start + gap / 2, seg - gap, false, tl, sz, style = Stroke(stroke, cap = StrokeCap.Butt))
            }
        }
        if (!ambient) when (stage) {
            ShiftStage.SHIFT, ShiftStage.OVER_REV -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                val fg = if (stage == ShiftStage.SHIFT && flash >= 0.5f && !night) SlRed else Color.White
                Text(ShiftLightCore.prompt(v.next).ifEmpty { "SHIFT" }, color = fg, fontSize = 44.sp, fontWeight = FontWeight.Black, fontFamily = FontFamily.Monospace)
                if (stage == ShiftStage.OVER_REV) Text("OVER-REV", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
            }
            ShiftStage.POST -> Text(qualityLabel(v.quality), color = qualityColor(v.quality).copy(alpha = dimK), fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, modifier = Modifier.align(Alignment.TopCenter).padding(top = 22.dp))
            else -> {}
        }
    }
}
