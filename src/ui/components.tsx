import React from 'react';
import { gearLabel } from '../telemetry/gearSelect';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Polyline, RadialGradient, Stop, Text as SvgText } from 'react-native-svg';
import { C, F, heat, pushColor, pushLabel, RADIUS, themed } from './theme';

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
  ticks?: number; tickLabel?: (v: number) => string; color?: string; thickness?: number; peak?: number;
  children?: React.ReactNode;
}) {
  const { size, value, min, max, redline, ticks = 0, tickLabel, color = C.accent, thickness = size * 0.06, peak } = props;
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
                <SvgText x={pl.x} y={pl.y + 4} fill={red ? C.hot : C.dim} fontSize={size * 0.045} textAnchor="middle" fontFamily={F.monoMed}>
                  {tickLabel(v)}
                </SvgText>
              )}
            </G>
          );
        })}
        {peak != null && peak > min && (() => {
          // peak-hold marker: a small bright tick across the track
          const a = A0 + (A1 - A0) * Math.max(0, Math.min(1, (peak - min) / (max - min)));
          const p0 = polar(cx, cy, r - thickness / 2 - 2, a), p1 = polar(cx, cy, r + thickness / 2 + 2, a);
          return <Line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={C.hot} strokeWidth={3} strokeLinecap="round" />;
        })()}
        {(() => { const p = polar(cx, cy, r, aV); return <Circle cx={p.x} cy={p.y} r={thickness * 0.55} fill={C.text} />; })()}
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>{props.children}</View>
    </View>
  );
}

/** Friction circle: 0.5 / 1.0 / 1.5 g rings, axis labels, comet trail and peak-hold ring. */
export function GCircle({ size, gLat, gLon, trail, maxG = 1.5, peak, none }: { size: number; gLat: number; gLon: number; trail: { gLat: number; gLon: number }[]; maxG?: number; peak?: number; none?: boolean }) {
  const c = size / 2, r = c - 16;
  const pos = (lat: number, lon: number) => ({ x: c + (Math.max(-maxG, Math.min(maxG, lat)) / maxG) * r, y: c - (Math.max(-maxG, Math.min(maxG, lon)) / maxG) * r });
  const p = pos(gLat, gLon);
  const g = Math.hypot(gLat, gLon);
  const dot = heat(g / 1.1);
  const n = trail.length;
  const lbl = { fill: C.dim, fontSize: 8.5, fontFamily: F.label, textAnchor: 'middle' as const };
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id="gc" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={C.accent2} stopOpacity="0.06" />
          <Stop offset="1" stopColor={C.accent2} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Circle cx={c} cy={c} r={r} fill="url(#gc)" />
      {[0.5, 1.0, 1.5].map((k) => (
        <G key={k}>
          <Circle cx={c} cy={c} r={(k / maxG) * r} stroke={k === 1 ? 'rgba(255,255,255,0.16)' : C.line} strokeWidth={1} strokeDasharray={k === 1 ? undefined : '2 4'} fill="none" />
          {k < maxG && <SvgText x={c + (k / maxG) * r * 0.71 + 2} y={c - (k / maxG) * r * 0.71 - 2} fill={C.faint} fontSize={7} fontFamily={F.monoMed}>{k.toFixed(1)}</SvgText>}
        </G>
      ))}
      {peak != null && peak > 0.05 && <Circle cx={c} cy={c} r={Math.min(1, peak / maxG) * r} stroke={C.hot} strokeOpacity={0.7} strokeDasharray="3 4" strokeWidth={1.5} fill="none" />}
      <Line x1={c} y1={c - r} x2={c} y2={c + r} stroke={C.line} />
      <Line x1={c - r} y1={c} x2={c + r} y2={c} stroke={C.line} />
      <SvgText {...lbl} x={c} y={10}>ACCEL</SvgText>
      <SvgText {...lbl} x={c} y={size - 3}>BRAKE</SvgText>
      <SvgText {...lbl} x={7} y={c + 3}>L</SvgText>
      <SvgText {...lbl} x={size - 7} y={c + 3}>R</SvgText>
      {!none && trail.map((t, i) => {
        if (i === 0) return null;
        const a = pos(trail[i - 1].gLat, trail[i - 1].gLon), b2 = pos(t.gLat, t.gLon);
        const f = i / n; // comet: thin and faint at the tail, bright at the head
        return <Line key={i} x1={a.x} y1={a.y} x2={b2.x} y2={b2.y} stroke={C.accent2} strokeOpacity={0.08 + f * 0.6} strokeWidth={0.8 + f * 2.2} strokeLinecap="round" />;
      })}
      {!none && <Circle cx={p.x} cy={p.y} r={9} stroke={dot} strokeOpacity={0.4} strokeWidth={1.5} fill="none" />}
      {!none && <Circle cx={p.x} cy={p.y} r={5} fill={dot} />}
      {!none && <Circle cx={p.x} cy={p.y} r={1.8} fill="#fff" />}
    </Svg>
  );
}

/** Glowing push-score ring: CRUISE / SPIRITED / ATTACK. */
export function PushRing({ score, size = 62 }: { score: number; size?: number }) {
  const col = pushColor(score), r = size / 2 - 6, c = size / 2;
  const a1 = -135 + 270 * Math.max(0.01, Math.min(1, score / 100));
  return (
    <View style={{ width: size, height: size + 12, alignItems: 'center' }}>
      <Svg width={size} height={size}>
        <Path d={arc(c, c, r, -135, 135)} stroke={C.panel2} strokeWidth={5} fill="none" strokeLinecap="round" />
        <Path d={arc(c, c, r, -135, a1)} stroke={col} strokeOpacity={0.25} strokeWidth={10} fill="none" strokeLinecap="round" />
        <Path d={arc(c, c, r, -135, a1)} stroke={col} strokeWidth={4} fill="none" strokeLinecap="round" />
        <SvgText x={c} y={c + 6} fill={col} fontSize={size * 0.3} fontFamily={F.mono} textAnchor="middle">{score}</SvgText>
      </Svg>
      <Text style={{ color: col, fontFamily: F.label, fontSize: 8, letterSpacing: 1.2, marginTop: -8 }}>{pushLabel(score)}</Text>
    </View>
  );
}

/** Mini route outline from a trip's downsampled lat/lon shape. */
export function RouteSilhouette({ shape, width, height, color = C.accent }: { shape?: [number, number][]; width: number; height: number; color?: string }) {
  if (!shape || shape.length < 2) return <View style={{ width, height }} />;
  const lats = shape.map((p) => p[0]), lons = shape.map((p) => p[1]);
  const la0 = Math.min(...lats), la1 = Math.max(...lats), lo0 = Math.min(...lons), lo1 = Math.max(...lons);
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const w = (lo1 - lo0) * k || 1e-6, h = la1 - la0 || 1e-6, pad = 6;
  const sc = Math.min((width - pad * 2) / w, (height - pad * 2) / h);
  const ox = (width - w * sc) / 2, oy = (height - h * sc) / 2;
  const pts = shape.map(([la, lo]) => `${(ox + (lo - lo0) * k * sc).toFixed(1)},${(oy + (la1 - la) * sc).toFixed(1)}`).join(' ');
  const first = pts.split(' ')[0].split(',').map(Number), last = pts.split(' ').slice(-1)[0].split(',').map(Number);
  return (
    <Svg width={width} height={height}>
      <Polyline points={pts} stroke={color} strokeOpacity={0.22} strokeWidth={6} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <Polyline points={pts} stroke={color} strokeWidth={1.8} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={first[0]} cy={first[1]} r={2.5} fill={C.good} />
      <Circle cx={last[0]} cy={last[1]} r={2.5} fill={C.hot} />
    </Svg>
  );
}

/** 6MT gear badge: thin accent edge, no halo. `unknown` (no engine rpm, or no data at all) shows an em dash; N only when rpm and speed say neutral. */
export function GearBadge({ gear, size = 64, unknown }: { gear: number | null | undefined; size?: number; unknown?: boolean }) {
  const g = gearLabel({ gear, known: !unknown });
  const off = g === '--';
  return (
    <View style={{ width: size, height: size, borderRadius: 10, borderWidth: 1, borderColor: off ? C.line : C.accent, backgroundColor: off ? C.panel2 : 'rgba(245,196,0,0.08)', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: off ? C.faint : C.accent, fontFamily: F.mono, fontSize: size * 0.52, lineHeight: size * 0.66 }}>{off ? '—' : g}</Text>
      <Text style={{ color: C.dim, fontFamily: F.label, fontSize: 7, letterSpacing: 1.5, marginTop: -2 }}>GEAR</Text>
    </View>
  );
}

/** Thin horizontal bar meter (throttle, brake, boost). */
export function BarMeter({ label, value, max, color, text }: { label: string; value: number; max: number; color: string; text: string }) {
  const f = Math.max(0, Math.min(1, value / max));
  return (
    <View style={{ marginVertical: 3 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: C.dim, fontFamily: F.label, fontSize: 9, letterSpacing: 1.2 }}>{label}</Text>
        <Text style={{ color: C.text, fontFamily: F.mono, fontSize: 10 }}>{text}</Text>
      </View>
      <View style={{ height: 5, borderRadius: 3, backgroundColor: C.panel2, marginTop: 3, overflow: 'hidden' }}>
        <View style={{ width: `${f * 100}%`, height: 5, borderRadius: 3, backgroundColor: color, shadowColor: color, shadowOpacity: 0.9, shadowRadius: 6 }} />
      </View>
    </View>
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

export function Tile({ label, value, unit, color, style, warn, sub, subColor, icon, onPress, confColor }: { label: string; value: string; unit?: string; color?: string; style?: ViewStyle; warn?: boolean; sub?: string; subColor?: string; icon?: IconName; onPress?: () => void; confColor?: string }) {
  const s = useBase();
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={[s.tile, warn && { borderColor: C.hot }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 }}>
        {icon ? <Icon name={icon} size={11} color={color ?? C.accent} /> : null}
        <Text style={[s.tileLabel, { marginBottom: 0, flex: 1 }]}>{label.toUpperCase()}</Text>
        {confColor ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: confColor }} /> : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={[s.tileValue, color ? { color } : null, warn ? { color: C.hot } : null]}>{value}</Text>
        {unit ? <Text style={s.tileUnit}> {unit}</Text> : null}
      </View>
      {sub ? <Text style={[s.tileSub, subColor ? { color: subColor } : null]}>{sub}</Text> : null}
    </Pressable>
  );
}

export function Button({ title, onPress, kind = 'primary', style, small }: { title: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; style?: ViewStyle; small?: boolean }) {
  const s = useBase();
  const bg = kind === 'primary' ? C.accent : kind === 'danger' ? C.hot : 'transparent';
  const fg = kind === 'ghost' ? C.text : '#000';
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg, opacity: pressed ? 0.7 : 1 }, kind !== 'ghost' && { shadowColor: bg, shadowOpacity: 0.7, shadowRadius: 10, elevation: 6 }, kind === 'ghost' && { borderWidth: 1, borderColor: C.line }, style]}>
      <Text style={[s.btnText, small && { fontSize: 13 }, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const s = useBase();
  return <Text style={s.section}>{children}</Text>;
}

export const useBase = themed(() => StyleSheet.create({
  tile: { backgroundColor: C.panel, borderRadius: RADIUS, padding: 12, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', minWidth: 0 },
  tileLabel: { color: C.dim, fontSize: 9.5, letterSpacing: 1.4, fontFamily: F.label, marginBottom: 4 },
  tileValue: { color: C.text, fontSize: 22, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  tileUnit: { color: C.dim, fontSize: 11, fontFamily: F.monoMed },
  tileSub: { color: C.dim, fontSize: 9, fontFamily: F.label, letterSpacing: 1, marginTop: 2 },
  btn: { paddingVertical: 14, paddingHorizontal: 18, borderRadius: 12, alignItems: 'center' },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontFamily: F.head, fontSize: 15, letterSpacing: 1 },
  section: { color: C.dim, fontSize: 11, fontFamily: F.head, letterSpacing: 2, marginTop: 18, marginBottom: 8 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, padding: 14, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)' },
}));

/** Full-width LED shift light: fills green -> amber -> red, all flash red at the shift point. */
export function ShiftLights({ rpm, start = 3500, shift = 6500, leds = 18 }: { rpm: number; start?: number; shift?: number; leds?: number }) {
  const f = (rpm - start) / (shift - start);
  const lit = Math.max(0, Math.min(leds, Math.ceil(f * leds)));
  return (
    <View style={{ flexDirection: 'row', gap: 4, height: 10, alignSelf: 'stretch' }}>
      {Array.from({ length: leds }, (_, i) => {
        const col = i < leds * 0.45 ? C.good : i < leds * 0.75 ? C.accent : C.hot;
        const on = rpm >= shift || i < lit; // steady at the shift point (no strobe)
        return <View key={i} style={{ flex: 1, borderRadius: 3, backgroundColor: on ? (rpm >= shift ? C.hot : col) : 'rgba(255,255,255,0.07)', shadowColor: rpm >= shift ? C.hot : col, shadowOpacity: on ? 0.9 : 0, shadowRadius: 6, elevation: on ? 4 : 0 }} />;
      })}
    </View>
  );
}

/** Compact selectable chip row: equal widths, yellow for the active option, graphite for the rest. */
export function Chips<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (k: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={{ flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: on ? C.accent : C.line, backgroundColor: on ? C.accent : C.panel }}>
            <Text style={{ color: on ? '#0A0B0C' : C.dim, fontFamily: F.head, letterSpacing: 1, fontSize: 11.5 }} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Small stroke icons for tiles and buttons. */
export type IconName = 'dist' | 'speed' | 'time' | 'g' | 'boost' | 'temp' | 'rpm' | 'elev' | 'flag' | 'play' | 'pause' | 'back' | 'fwd' | 'peak' | 'oil' | 'coolant' | 'air' | 'spark' | 'battery' | 'trophy' | 'plug';
const ICONS: Record<IconName, string> = {
  dist: 'M4 18c4-10 12-2 16-12M4 18h2M18 6h2',
  speed: 'M4 16a8 8 0 1 1 16 0M12 16l4-5',
  time: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8v4l3 2',
  g: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 12l4-4',
  boost: 'M4 14h4l2-6 4 10 2-4h4',
  temp: 'M10 4h4v10a4 4 0 1 1-4 0zM12 10v6',
  rpm: 'M4 16a8 8 0 0 1 16 0M12 16l-4-5M8 20h8',
  elev: 'M3 19l6-9 4 5 3-4 5 8z',
  flag: 'M6 20V4M6 4h11l-2 4 2 4H6',
  play: 'M8 5v14l11-7z',
  pause: 'M8 5v14M16 5v14',
  back: 'M18 6v12L9 12zM7 6v12',
  fwd: 'M6 6v12l9-6zM17 6v12',
  peak: 'M4 18l5-8 4 4 7-10',
  oil: 'M3 11h10l3-2.5 5 1.5-4.5 5.5H6a3 3 0 0 1-3-3zM7 11V8h4v3M20.5 15.5v1.5',
  coolant: 'M12 3v9M9.5 5.5H12M9.5 8.5H12M10 12.5a3 3 0 1 0 4 0V3M3 20c2-1.4 4-1.4 6 0s4 1.4 6 0 4-1.4 6 0',
  air: 'M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7',
  spark: 'M12 2v3M9 5h6v5H9zM10 10v4h4v-4M12 14v3M8.5 21l3.5-4 3.5 4',
  battery: 'M3 7h18v12H3zM7 4.5V7M17 4.5V7M6.5 13h4M15 11v4M13 13h4',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7',
  plug: 'M3 8h18v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 11h.01M10.5 11h.01M14 11h.01M17.5 11h.01M8.5 14h.01M12 14h.01M15.5 14h.01M8 17v3M16 17v3',
};
export function Icon({ name, size = 16, color = C.text }: { name: IconName; size?: number; color?: string }) {
  const fill = name === 'play' || name === 'back' || name === 'fwd' ? color : 'none';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ICONS[name]} stroke={color} strokeWidth={2} fill={fill} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
