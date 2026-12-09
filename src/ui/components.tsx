import React from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Polyline, Stop, Text as SvgText } from 'react-native-svg';
import { C, heat } from './theme';

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
};
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
  return `M ${p0.x} ${p0.y} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${p1.x} ${p1.y}`;
};

/** Sweeping arc gauge, 270° wide. */
export function ArcGauge(props: {
  size: number; value: number; min: number; max: number; redline?: number;
  ticks?: number; tickLabel?: (v: number) => string; color?: string; thickness?: number;
  children?: React.ReactNode;
}) {
  const { size, value, min, max, redline, ticks = 0, tickLabel, color = C.accent, thickness = size * 0.06 } = props;
  const cx = size / 2, cy = size / 2, r = size / 2 - thickness - 14;
  const A0 = -135, A1 = 135;
  const f = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const aV = A0 + (A1 - A0) * f;
  const aR = redline != null ? A0 + (A1 - A0) * ((redline - min) / (max - min)) : null;
  const hot = redline != null && value >= redline;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Defs>
          <LinearGradient id="g" x1="0" y1="1" x2="1" y2="0">
            <Stop offset="0" stopColor={color} stopOpacity="0.35" />
            <Stop offset="1" stopColor={hot ? C.hot : color} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Path d={arc(cx, cy, r, A0, A1)} stroke={C.panel2} strokeWidth={thickness} fill="none" strokeLinecap="round" />
        {aR != null && <Path d={arc(cx, cy, r, aR, A1)} stroke={C.hot} strokeOpacity={0.35} strokeWidth={thickness} fill="none" />}
        {f > 0.002 && <Path d={arc(cx, cy, r, A0, aV)} stroke="url(#g)" strokeWidth={thickness} fill="none" strokeLinecap="round" />}
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const v = min + ((max - min) * i) / ticks;
          const a = A0 + ((A1 - A0) * i) / ticks;
          const p0 = polar(cx, cy, r + thickness / 2 + 3, a), p1 = polar(cx, cy, r + thickness / 2 + 9, a);
          const pl = polar(cx, cy, r - thickness / 2 - 12, a);
          const red = redline != null && v >= redline;
          return (
            <G key={i}>
              <Line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={red ? C.hot : C.faint} strokeWidth={2} />
              {tickLabel && (
                <SvgText x={pl.x} y={pl.y + 4} fill={red ? C.hot : C.dim} fontSize={size * 0.045} textAnchor="middle" fontWeight="600">
                  {tickLabel(v)}
                </SvgText>
              )}
            </G>
          );
        })}
        {(() => { const p = polar(cx, cy, r, aV); return <Circle cx={p.x} cy={p.y} r={thickness * 0.55} fill={C.text} />; })()}
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>{props.children}</View>
    </View>
  );
}

/** Friction circle: where the car is in the grip envelope, with a fading trail. */
export function GCircle({ size, gLat, gLon, trail, maxG = 1.2 }: { size: number; gLat: number; gLon: number; trail: { gLat: number; gLon: number }[]; maxG?: number }) {
  const c = size / 2, r = c - 6;
  const pos = (lat: number, lon: number) => ({ x: c + (lat / maxG) * r, y: c - (lon / maxG) * r });
  const p = pos(gLat, gLon);
  const g = Math.hypot(gLat, gLon);
  return (
    <Svg width={size} height={size}>
      {[0.25, 0.5, 0.75, 1].map((k) => (
        <Circle key={k} cx={c} cy={c} r={r * k} stroke={k === 1 ? C.line : C.panel2} strokeWidth={1} fill="none" />
      ))}
      <Line x1={c} y1={6} x2={c} y2={size - 6} stroke={C.panel2} />
      <Line x1={6} y1={c} x2={size - 6} y2={c} stroke={C.panel2} />
      {trail.length > 1 && (
        <Polyline points={trail.map((t) => { const q = pos(t.gLat, t.gLon); return `${q.x},${q.y}`; }).join(' ')} stroke={C.accent2} strokeOpacity={0.45} strokeWidth={2} fill="none" />
      )}
      <Circle cx={p.x} cy={p.y} r={9} fill={heat(g / 1.0)} />
      <Circle cx={p.x} cy={p.y} r={14} stroke={heat(g / 1.0)} strokeOpacity={0.35} strokeWidth={3} fill="none" />
    </Svg>
  );
}

export function Sparkline({ data, width, height, color = C.accent, min, max }: { data: number[]; width: number; height: number; color?: string; min?: number; max?: number }) {
  if (data.length < 2) return <View style={{ width, height }} />;
  const lo = min ?? Math.min(...data), hi = max ?? Math.max(...data);
  const span = hi - lo || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * width},${height - ((v - lo) / span) * (height - 2) - 1}`).join(' ');
  return (
    <Svg width={width} height={height}>
      <Polyline points={pts} stroke={color} strokeWidth={1.5} fill="none" />
    </Svg>
  );
}

export function Tile({ label, value, unit, color, style, warn }: { label: string; value: string; unit?: string; color?: string; style?: ViewStyle; warn?: boolean }) {
  return (
    <View style={[s.tile, warn && { borderColor: C.hot }, style]}>
      <Text style={s.tileLabel}>{label.toUpperCase()}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={[s.tileValue, color ? { color } : null, warn ? { color: C.hot } : null]}>{value}</Text>
        {unit ? <Text style={s.tileUnit}> {unit}</Text> : null}
      </View>
    </View>
  );
}

export function Button({ title, onPress, kind = 'primary', style, small }: { title: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; style?: ViewStyle; small?: boolean }) {
  const bg = kind === 'primary' ? C.accent : kind === 'danger' ? C.hot : 'transparent';
  const fg = kind === 'ghost' ? C.text : '#000';
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg, opacity: pressed ? 0.7 : 1 }, kind === 'ghost' && { borderWidth: 1, borderColor: C.line }, style]}>
      <Text style={[s.btnText, small && { fontSize: 13 }, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text style={s.section}>{children}</Text>;
}

export const s = StyleSheet.create({
  tile: { backgroundColor: C.panel, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: C.line, minWidth: 0 },
  tileLabel: { color: C.dim, fontSize: 10, letterSpacing: 1.2, fontWeight: '700', marginBottom: 4 },
  tileValue: { color: C.text, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tileUnit: { color: C.dim, fontSize: 12, fontWeight: '600' },
  btn: { paddingVertical: 14, paddingHorizontal: 18, borderRadius: 12, alignItems: 'center' },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontWeight: '800', fontSize: 15, letterSpacing: 0.5 },
  section: { color: C.dim, fontSize: 12, fontWeight: '800', letterSpacing: 1.5, marginTop: 18, marginBottom: 8 },
});
