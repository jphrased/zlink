package com.jay.zlink.wear

import androidx.compose.foundation.Canvas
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
fun qualityLabel(q: String?): String = CockpitCore.qualityText(q)

/** Night-dim: the pref, or "auto" between 7 pm and 7 am. */
fun ringNight(pref: String = WatchPrefs.ringBrightness(), hour: Int = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)): Boolean =
    pref == "night" || (pref == "auto" && (hour >= 19 || hour < 7))

/**
 * Perimeter shift-light ring: 24 bezel segments that fill in pairs from 6 o'clock up to 12 (green), turn solid
 * amber at Get Ready, steady white with a big "↑ 4TH" on Shift, steady red on Over-rev, and tint by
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
    val n = ShiftLightConfig.SEGMENTS_WATCH

    val (ring, lit) = when (stage) {
        ShiftStage.APPROACH -> SlGreen to ShiftLightCore.litSegments(v.fill, n)
        ShiftStage.READY -> SlAmber to n
        // Watch Ultra spec: a brief, steady high-contrast ring, no repeated flashing
        ShiftStage.SHIFT -> (if (night) SlRed else Color.White) to n
        ShiftStage.OVER_REV -> SlRed to n
        ShiftStage.POST -> qualityColor(v.quality) to n
        else -> SlOff to 0
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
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
                val fg = Color.White
                Text(ShiftLightCore.prompt(v.next).ifEmpty { "SHIFT" }, color = fg, fontSize = 44.sp, fontWeight = FontWeight.Black, fontFamily = FontFamily.Monospace)
                if (stage == ShiftStage.OVER_REV) Text("OVER-REV", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
            }
            ShiftStage.POST -> Text(qualityLabel(v.quality), color = qualityColor(v.quality).copy(alpha = dimK), fontSize = 11.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, modifier = Modifier.align(Alignment.TopCenter).padding(top = 22.dp))
            else -> {}
        }
    }
}
