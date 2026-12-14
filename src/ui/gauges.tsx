import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { C, F } from './theme';

const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};
const arcD = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
  return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
};

const TA0 = -130, TA1 = 130, TMAX = 8000, TV = 300, TR = 120, TTH = 14, TCX = 150, TCY = 150;

/** Tach face (track, red zone, ticks, numbers): drawn once per size/redline, not on every rpm change. */
const TachFace = React.memo(function TachFace({ size, redline }: { size: number; redline: number }) {
  const ar = TA0 + (TA1 - TA0) * (redline / TMAX);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${TV} ${TV}`} style={StyleSheet.absoluteFill}>
      <Path d={arcD(TCX, TCY, TR, TA0, TA1)} stroke="rgba(255,255,255,0.06)" strokeWidth={TTH} fill="none" strokeLinecap="round" />
      <Path d={arcD(TCX, TCY, TR, ar, TA1)} stroke={C.hot} strokeOpacity={0.3} strokeWidth={TTH} fill="none" />
      {Array.from({ length: 41 }, (_, i) => {
        const a = TA0 + ((TA1 - TA0) * i) / 40, major = i % 5 === 0, red = (i / 40) * TMAX >= redline;
        const [x0, y0] = polar(TCX, TCY, TR + TTH / 2 + 4, a), [x1, y1] = polar(TCX, TCY, TR + TTH / 2 + (major ? 13 : 8), a);
        return <Line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke={red ? C.hot : major ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.18)'} strokeWidth={major ? 2 : 1} />;
      })}
      {Array.from({ length: 9 }, (_, i) => {
        const [x, y] = polar(TCX, TCY, TR - TTH - 10, TA0 + ((TA1 - TA0) * i) / 8);
        return <SvgText key={i} x={x} y={y + 5} fontSize={15} fontFamily={F.label} textAnchor="middle" fill={i * 1000 >= redline ? C.hot : 'rgba(255,255,255,0.5)'}>{i}</SvgText>;
      })}
      <SvgText x={TCX} y={274} fontSize={11} fontFamily={F.label} letterSpacing={1.5} textAnchor="middle" fill="rgba(255,255,255,0.4)">×1000 RPM</SvgText>
    </Svg>
  );
});

/** Big tachometer: 0-8k, minor ticks, numbers inside the arc, glowing yellow sweep, red zone, red peak tick.
 *  The static face is memoized; only the sweep, knob, band and peak tick redraw with rpm. */
export function Tach({ size, rpm, peak, redline, band, children }: { size: number; rpm: number; peak?: number; redline: number; band?: { lo: number; hi: number; ok: boolean } | null; children?: React.ReactNode }) {
  const A0 = TA0, A1 = TA1, max = TMAX, r = TR, th = TTH, cx = TCX, cy = TCY;
  const f = Math.max(0, Math.min(1, rpm / max)), av = A0 + (A1 - A0) * f;
  const ap = peak ? A0 + (A1 - A0) * Math.min(1, peak / max) : null;
  const hot = rpm >= redline - 300;
  const [kx, ky] = polar(cx, cy, r, av);
  return (
    <View style={{ width: size, height: size * 0.94 }}>
      <TachFace size={size} redline={redline} />
      <Svg width={size} height={size} viewBox={`0 0 ${TV} ${TV}`}>
        <Defs>
          <LinearGradient id="tg" x1="0" y1="1" x2="1" y2="0">
            <Stop offset="0" stopColor={C.accent} stopOpacity="0.35" />
            <Stop offset="0.8" stopColor={C.accent} />
            <Stop offset="1" stopColor={hot ? C.hot : '#FFD24D'} />
          </LinearGradient>
        </Defs>
        {band && (
          // heel-toe window for the next lower gear: cyan while waiting, green once the blip lands in it
          <Path d={arcD(cx, cy, r + th / 2 + 9, A0 + (A1 - A0) * Math.min(1, band.lo / max), A0 + (A1 - A0) * Math.min(1, band.hi / max))} stroke={band.ok ? C.good : C.accent2} strokeWidth={7} fill="none" strokeLinecap="round" />
        )}
        {f > 0.003 && (
          <G>
            <Path d={arcD(cx, cy, r, A0, av)} stroke={C.accent} strokeOpacity={0.18} strokeWidth={th + 12} fill="none" strokeLinecap="round" />
            <Path d={arcD(cx, cy, r, A0, av)} stroke="url(#tg)" strokeWidth={th} fill="none" strokeLinecap="round" />
          </G>
        )}
        {ap != null && (() => {
          const [x0, y0] = polar(cx, cy, r - th / 2 - 3, ap), [x1, y1] = polar(cx, cy, r + th / 2 + 3, ap);
          return <Line x1={x0} y1={y0} x2={x1} y2={y1} stroke={C.hot} strokeWidth={3} strokeLinecap="round" />;
        })()}
        <Circle cx={kx} cy={ky} r={13} fill={hot ? C.hot : C.accent} fillOpacity={0.25} />
        <Circle cx={kx} cy={ky} r={7} fill="#fff" />
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: size * 0.04 }]} pointerEvents="none">{children}</View>
    </View>
  );
}

/** Compact boost gauge: grey sweep under vacuum, glowing cyan in boost, zero tick and red peak tick. */
export function BoostGauge({ size, value, min, max, peak, unit, digits = 1 }: { size: number; value: number; min: number; max: number; peak?: number; unit: string; digits?: number }) {
  const A0 = -120, A1 = 120, cx = 60, cy = 60, r = 44;
  const t = (v: number) => A0 + (A1 - A0) * Math.max(0, Math.min(1, (v - min) / (max - min)));
  const av = t(value), az = t(0);
  const pos = value >= 0;
  const tick = (a: number, col: string, w: number) => { const [x0, y0] = polar(cx, cy, 37, a), [x1, y1] = polar(cx, cy, 51, a); return <Line x1={x0} y1={y0} x2={x1} y2={y1} stroke={col} strokeWidth={w} strokeLinecap="round" />; };
  return (
    <View style={{ width: size, height: size * 0.85 }}>
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Path d={arcD(cx, cy, r, A0, A1)} stroke="rgba(255,255,255,0.07)" strokeWidth={8} fill="none" strokeLinecap="round" />
        {pos && av - az > 0.5 && <Path d={arcD(cx, cy, r, az, av)} stroke={C.accent2} strokeOpacity={0.25} strokeWidth={15} fill="none" strokeLinecap="round" />}
        <Path d={pos ? arcD(cx, cy, r, az, Math.max(az + 0.1, av)) : arcD(cx, cy, r, av, az)} stroke={pos ? C.accent2 : 'rgba(255,255,255,0.35)'} strokeWidth={8} fill="none" strokeLinecap="round" />
        {tick(az, 'rgba(255,255,255,0.4)', 1.5)}
        {peak != null && tick(t(peak), C.hot, 2.5)}
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: size * 0.1 }]} pointerEvents="none">
        <Text style={{ color: pos ? C.accent2 : '#4FC3F7', fontFamily: F.mono, fontSize: size * 0.2, textShadowColor: C.accent2, textShadowRadius: pos ? 10 : 0, fontVariant: ['tabular-nums'] }}>{value.toFixed(digits)}</Text>
        <Text style={{ color: C.dim, fontFamily: F.label, fontSize: 10, letterSpacing: 1.2 }}>{unit.toUpperCase()}{value < 0 ? ' VAC' : ''}</Text>
      </View>
    </View>
  );
}
