import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { C, F } from './theme';
import { RPM_SCALE_MAX } from '../cockpit/replayModel';

const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};
const arcD = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
  return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
};

const TA0 = -130, TA1 = 130, TMAX = RPM_SCALE_MAX, TV = 300, TR = 122, TTH = 8, TCX = 150, TCY = 150;

/** Tach face: linear 0–7,000 rpm (the same scale as the landscape strip), thin track, configured-redline zone,
 *  fine evenly spaced ticks every 100 rpm (500 / 1,000 rpm longer), numbers inside the arc. Drawn once per size/redline, not on every rpm change. */
const TachFace = React.memo(function TachFace({ size, redline }: { size: number; redline: number }) {
  const ar = TA0 + (TA1 - TA0) * (redline / TMAX);
  const n = TMAX / 100;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${TV} ${TV}`} style={StyleSheet.absoluteFill}>
      <Path d={arcD(TCX, TCY, TR, TA0, TA1)} stroke="rgba(255,255,255,0.07)" strokeWidth={TTH} fill="none" strokeLinecap="round" />
      <Path d={arcD(TCX, TCY, TR, ar, TA1)} stroke={C.hot} strokeOpacity={0.35} strokeWidth={TTH} fill="none" />
      {Array.from({ length: n + 1 }, (_, i) => {
        const a = TA0 + ((TA1 - TA0) * i) / n, major = i % 10 === 0, mid = i % 5 === 0, red = i * 100 >= redline;
        const r0 = TR + TTH / 2 + 4, len = major ? 10 : mid ? 7 : 4;
        const [x0, y0] = polar(TCX, TCY, r0, a), [x1, y1] = polar(TCX, TCY, r0 + len, a);
        return <Line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke={red ? C.hot : 'rgba(255,255,255,1)'} strokeOpacity={red ? (major ? 1 : 0.7) : major ? 0.7 : mid ? 0.4 : 0.2} strokeWidth={major ? 1.6 : 1} />;
      })}
      {Array.from({ length: TMAX / 1000 + 1 }, (_, i) => {
        const [x, y] = polar(TCX, TCY, TR - TTH - 19, TA0 + ((TA1 - TA0) * i * 1000) / TMAX);
        return <SvgText key={i} x={x} y={y + 5} fontSize={14} fontFamily={F.label} textAnchor="middle" fill={i * 1000 >= redline ? C.hot : 'rgba(255,255,255,0.55)'}>{i}</SvgText>;
      })}
      <SvgText x={TCX} y={256} fontSize={10} fontFamily={F.label} letterSpacing={1.5} textAnchor="middle" fill="rgba(255,255,255,0.4)">×1000 RPM</SvgText>
    </Svg>
  );
});

/** Big tachometer: one clean yellow sweep with a small endpoint, red zone from the configured redline,
 *  red peak tick, heel-toe band. `rpm` null (no engine data) draws the empty face only.
 *  The static face is memoized; only the sweep, endpoint, band and peak tick redraw with rpm. */
export function Tach({ size, rpm, peak, redline, band, shiftAt, children }: { size: number; rpm: number | null; peak?: number; redline: number; band?: { lo: number; hi: number; ok: boolean } | null; shiftAt?: number; children?: React.ReactNode }) {
  const A0 = TA0, A1 = TA1, max = TMAX, r = TR, th = TTH, cx = TCX, cy = TCY;
  const f = rpm == null ? 0 : Math.max(0, Math.min(1, rpm / max)), av = A0 + (A1 - A0) * f;
  const ap = peak ? A0 + (A1 - A0) * Math.min(1, peak / max) : null;
  // shift feedback lives on the ring (no separate LED strip): the target tick, a cue arc over the last
  // 600 rpm before it (same rule as the landscape strip), and the sweep turns red at or past the target
  const tgt = shiftAt ?? redline - 300;
  const at = (x: number) => A0 + (A1 - A0) * Math.max(0, Math.min(1, x / max));
  const near = rpm != null && rpm >= tgt - 600 && rpm < tgt;
  const hot = rpm != null && rpm >= tgt;
  const col = hot ? C.hot : C.accent;
  const [kx, ky] = polar(cx, cy, r, av);
  return (
    <View style={{ width: size, height: size * 0.875 }}>
      <TachFace size={size} redline={redline} />
      <Svg width={size} height={size} viewBox={`0 0 ${TV} ${TV}`}>
        {band && (
          // heel-toe window for the next lower gear: cyan while waiting, green once the blip lands in it
          <Path d={arcD(cx, cy, r + th / 2 + 9, A0 + (A1 - A0) * Math.min(1, band.lo / max), A0 + (A1 - A0) * Math.min(1, band.hi / max))} stroke={band.ok ? C.good : C.accent2} strokeWidth={5} fill="none" strokeLinecap="round" />
        )}
        {shiftAt != null && (() => {
          const [x0, y0] = polar(cx, cy, r - th / 2 - 2, at(tgt)), [x1, y1] = polar(cx, cy, r + th / 2 + 13, at(tgt));
          return <Line x1={x0} y1={y0} x2={x1} y2={y1} stroke={C.accent} strokeWidth={2.2} strokeLinecap="round" />;
        })()}
        {(near || hot) && <Path d={arcD(cx, cy, r + th / 2 + 9, at(tgt - 600), at(hot ? Math.min(max, rpm!) : tgt))} stroke={hot ? C.hot : C.accent} strokeOpacity={hot ? 1 : 0.85} strokeWidth={4} fill="none" strokeLinecap="round" />}
        {f > 0.003 && (
          <G>
            <Path d={arcD(cx, cy, r, A0, av)} stroke={col} strokeOpacity={hot ? 0.3 : 0.12} strokeWidth={th + 8} fill="none" strokeLinecap="round" />
            <Path d={arcD(cx, cy, r, A0, av)} stroke={col} strokeWidth={th} fill="none" strokeLinecap="round" />
          </G>
        )}
        {ap != null && (() => {
          const [x0, y0] = polar(cx, cy, r - th / 2 - 3, ap), [x1, y1] = polar(cx, cy, r + th / 2 + 3, ap);
          return <Line x1={x0} y1={y0} x2={x1} y2={y1} stroke={C.hot} strokeWidth={2} strokeLinecap="round" />;
        })()}
        {f > 0.003 && <Circle cx={kx} cy={ky} r={5.5} fill={col} />}
        {f > 0.003 && <Circle cx={kx} cy={ky} r={3} fill="#fff" />}
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: size * 0.02 }]} pointerEvents="none">{children}</View>
    </View>
  );
}

/** Compact boost gauge: crisp cyan arc in boost, grey under vacuum, zero tick and red peak tick. `value`
 *  null (no MAP reading) shows an empty arc and an em dash. */
export function BoostGauge({ size, value, min, max, peak, unit, digits = 1 }: { size: number; value: number | null; min: number; max: number; peak?: number; unit: string; digits?: number }) {
  const A0 = -125, A1 = 125, cx = 60, cy = 60, r = 46;
  const t = (v: number) => A0 + (A1 - A0) * Math.max(0, Math.min(1, (v - min) / (max - min)));
  const az = t(0);
  const has = value != null;
  const av = has ? t(value) : az;
  const pos = has && value >= 0;
  const tick = (a: number, col: string, w: number) => { const [x0, y0] = polar(cx, cy, 39, a), [x1, y1] = polar(cx, cy, 53, a); return <Line x1={x0} y1={y0} x2={x1} y2={y1} stroke={col} strokeWidth={w} strokeLinecap="round" />; };
  return (
    <View style={{ width: size, height: size * 0.84 }}>
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Path d={arcD(cx, cy, r, A0, A1)} stroke="rgba(255,255,255,0.07)" strokeWidth={6} fill="none" strokeLinecap="round" />
        {has && (pos ? av - az > 0.5 : az - av > 0.5) && <Path d={pos ? arcD(cx, cy, r, az, av) : arcD(cx, cy, r, av, az)} stroke={pos ? C.accent2 : 'rgba(255,255,255,0.35)'} strokeWidth={6} fill="none" strokeLinecap="round" />}
        {tick(az, 'rgba(255,255,255,0.4)', 1.2)}
        {peak != null && tick(t(peak), C.hot, 2)}
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: size * 0.08 }]} pointerEvents="none">
        <Text style={{ color: !has ? C.faint : pos ? C.accent2 : C.text, fontFamily: F.mono, fontSize: size * 0.22, fontVariant: ['tabular-nums'] }}>{has ? value.toFixed(digits) : '—'}</Text>
        <Text style={{ color: C.dim, fontFamily: F.label, fontSize: 10, letterSpacing: 1.2 }}>{unit.toUpperCase()}{has && value < 0 ? ' VAC' : ''}</Text>
      </View>
    </View>
  );
}
