/** Building blocks shared by the landscape cockpit and the landscape replay (same look, same hierarchy). */
import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { ACCENTS, K, SEM } from '../../cockpit/accent';
import { RPM_SCALE_MAX, tachSegments, ValueState } from '../../cockpit/replayModel';
import { setSettings, useSettings } from '../../telemetry/settings';
import { F } from '../../ui/theme';

export const TAB_FONT = F.head;

/** Thin segmented RPM strip, linear 0–7,000 rpm, with a white marker at the shift target. */
export function RpmStrip({ rpm, target, accent, n = 40, height = 14, dim }: { rpm: number | null; target: number; accent: string; n?: number; height?: number; dim?: boolean }) {
  // Tapered tach (same geometry as Studio's Tach): linear 0–7,000 with ticks 1–7, colour easing into the
  // shift target over the last 1,500 rpm, red past it, a separate target marker and a 2 s peak-hold marker.
  const segs = tachSegments(rpm, n, target);
  const hold = useRef<{ t: number; v: number }[]>([]);
  const now = Date.now();
  if (rpm != null && rpm > 0) hold.current.push({ t: now, v: rpm });
  while (hold.current.length && now - hold.current[0].t > 2000) hold.current.shift();
  const peak = hold.current.reduce((m, x) => Math.max(m, x.v), 0);
  const frac = (r: number) => `${(Math.min(RPM_SCALE_MAX, Math.max(0, r)) / RPM_SCALE_MAX) * 100}%` as const;
  return (
    <View style={{ paddingTop: 4, opacity: dim ? 0.45 : 1 }} accessibilityLabel={`RPM ${rpm == null ? 'unknown' : Math.round(rpm)}, shift target ${target}`}>
      <View style={{ flexDirection: 'row', gap: 1.5, height, alignItems: 'flex-end' }}>
        {segs.map((sg, i) => (
          <View key={i} style={{
            flex: 1, borderRadius: 1, height: height * (0.42 + 0.58 * ((i + 1) / n)),
            backgroundColor: !sg.lit ? (sg.zone === 'over' ? 'rgba(244,63,94,0.16)' : 'rgba(148,163,184,0.13)') : sg.zone === 'over' ? SEM.crit : sg.zone === 'near' ? accent : '#E6E8EC',
            opacity: sg.lit && sg.zone === 'near' ? 0.55 + 0.45 * sg.ramp : 1,
          }} />
        ))}
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: frac(target), top: 1, width: 2, marginLeft: -1, height: height + 6, backgroundColor: accent }} />
      {peak > 300 && <View pointerEvents="none" style={{ position: 'absolute', left: frac(peak), bottom: 11, width: 1.5, height: height * 0.9, backgroundColor: '#fff', opacity: 0.85 }} />}
      <View style={{ height: 10, marginTop: 1 }}>
        {[1, 2, 3, 4, 5, 6, 7].map((k) => (
          <Text key={k} style={[x.tick, { left: frac(k * 1000), marginLeft: k === 7 ? -8 : -3 }]}>{k}</Text>
        ))}
      </View>
    </View>
  );
}

/** Large speed and gear side by side. `gearSmall` when the gear tile shows a transition ("4 → 3"). */
export function SpeedGear({ speed, unit, source, gear, gearSub, gearSmall, accent, scale = 1, dim }: { speed: string; unit: string; source: string; gear: string; gearSub: string; gearSmall?: boolean; accent: string; scale?: number; dim?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'stretch', opacity: dim ? 0.45 : 1 }}>
      <View style={{ flex: 1 }}>
        <Text style={x.lab}>SPEED · {source}</Text>
        <Text style={[x.num, { fontSize: 60 * scale, lineHeight: 62 * scale }]} numberOfLines={1} adjustsFontSizeToFit>{speed}</Text>
        <Text style={x.lab}>{unit.toUpperCase()}</Text>
      </View>
      <View style={[x.gearBox, { width: 66 * scale + (gearSmall ? 16 : 0), borderLeftColor: accent }]} accessibilityLabel={`Gear ${gear}, ${gearSub}`}>
        <Text style={x.lab}>GEAR</Text>
        <Text style={[x.num, { color: gear === '—' ? K.faint : accent, fontSize: (gearSmall ? 24 : 54) * scale, lineHeight: 62 * scale }]} numberOfLines={1}>{gear}</Text>
        <Text style={[x.lab, { fontSize: 7.5 }]} numberOfLines={1}>{gearSub}</Text>
      </View>
    </View>
  );
}

const STATE_TEXT: Record<ValueState, string> = { measured: '', derived: '≈ ', stale: 'STALE ', unavailable: '', demo: 'SIM ', gap: 'GAP · HELD ' };
const held = (st: ValueState) => st === 'stale' || st === 'gap';
/** A small readout tile; its data state is shown in words, not only in colour. */
export function Tile({ label, value, unit, state, note, style }: { label: string; value: string; unit?: string; state: ValueState; note?: string; style?: ViewStyle }) {
  const off = state === 'unavailable';
  return (
    <View style={[x.tile, style, { opacity: held(state) ? 0.5 : 1 }]}>
      <Text style={x.lab} numberOfLines={1}>{label}</Text>
      <Text style={[x.num, { fontSize: 19, color: off ? K.faint : K.text }]} numberOfLines={1}>{off ? '—' : value}{!off && unit ? <Text style={{ fontSize: 10, color: K.sub }}> {unit}</Text> : null}</Text>
      {(note || state !== 'measured') && <Text style={[x.note, (state === 'demo' || state === 'gap') && { color: SEM.warn }]} numberOfLines={1}>{STATE_TEXT[state]}{note ?? (off ? 'no verified signal' : '')}</Text>}
    </View>
  );
}

/** One row of the right-hand context panel. */
export function Row({ label, value, unit, tag, state, tagColor, detail, bar, accent, meter }: { label: string; value: string; unit?: string; tag?: string; state: ValueState; tagColor?: string; detail?: boolean; bar?: number | null; accent?: string; meter?: boolean }) {
  const off = state === 'unavailable';
  // primary cards stay crisp: provenance (PIDs, formulas) shows only in detail views; signal state always shows
  const showTag = !!tag && (detail || !!tagColor || off);
  const stateWord = STATE_TEXT[state].trim();
  return (
    <View style={[x.row, { opacity: held(state) ? 0.5 : 1 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={x.lab} numberOfLines={1}>{label}{stateWord && !showTag ? <Text style={{ color: state === 'demo' ? SEM.warn : K.faint }}>  {stateWord}</Text> : null}</Text>
        {showTag && <Text style={[x.note, tagColor ? { color: tagColor } : null]} numberOfLines={1}>{STATE_TEXT[state]}{tag}</Text>}
        {meter ? <View style={x.meterTrack}>{Array.from({ length: 12 }, (_, i) => <View key={i} style={[x.meterSegment, !off && !held(state) && bar != null && bar * 12 > i && { backgroundColor: accent ?? K.text }]} />)}</View> : bar != null && !off && <View style={x.barTrack}><View style={[x.barFill, { width: `${Math.max(0, Math.min(1, bar)) * 100}%`, backgroundColor: accent ?? K.text }]} /></View>}
      </View>
      <Text style={[x.num, { fontSize: 19, color: off ? K.faint : K.text }]} numberOfLines={1}>{off ? '—' : value}{!off && unit ? <Text style={{ fontSize: 9, color: K.sub }}> {unit}</Text> : null}</Text>
    </View>
  );
}

/** Segmented control (tabs, stage switch, rates). */
export function Seg<T extends string | number>({ value, options, onChange, accent, size = 'm' }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; accent: string; size?: 's' | 'm' }) {
  return (
    <View style={x.seg}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={String(o.key)} onPress={() => onChange(o.key)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={[x.segB, size === 's' && { paddingHorizontal: 3, minWidth: 0, flex: 1, minHeight: 30 }, on && { backgroundColor: accent }]}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[x.segT, size === 's' && { fontSize: 9, letterSpacing: 0.15 }, on && { color: K.ink }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Small outlined chip (effects, status, mode). */
export function Chip({ text, on, accent, color }: { text: string; on?: boolean; accent: string; color?: string }) {
  const c = color ?? (on ? accent : K.faint);
  return <View style={[x.chip, { borderColor: on || color ? c : K.line2 }]}><Text style={[x.chipT, { color: c }]} numberOfLines={1}>{text}</Text></View>;
}

/** Accent picker: a dot that opens a small popover with the five accents. */
export function AccentPicker({ accent, up = true }: { accent: string; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const cur = useSettings().accent;
  return (
    <View>
      {open && (
        <View style={[x.pop, up ? { bottom: 50 } : { top: 46 }]}>
          <Text style={[x.lab, { paddingHorizontal: 6, paddingBottom: 4 }]}>ACCENT</Text>
          {ACCENTS.map((a) => (
            <Pressable key={a.key} onPress={() => { setSettings({ accent: a.key }); setOpen(false); }} style={[x.popRow, cur === a.key && { backgroundColor: 'rgba(56,189,248,0.14)' }]} accessibilityRole="button" accessibilityLabel={a.label}>
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: a.color }} />
              <Text style={{ color: K.text, fontFamily: F.label, fontSize: 12 }}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Pressable onPress={() => setOpen(!open)} style={x.iconBtn} accessibilityLabel="Accent colour" hitSlop={4}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: accent, borderWidth: 3, borderColor: K.panel }} />
      </Pressable>
    </View>
  );
}

export const x = StyleSheet.create({
  lab: { color: K.sub, fontFamily: F.label, fontSize: 8.5, letterSpacing: 1.1 },
  note: { color: K.faint, fontFamily: F.label, fontSize: 8, letterSpacing: 0.3 },
  num: { color: K.text, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  gearBox: { alignItems: 'center', justifyContent: 'center', paddingBottom: 2, backgroundColor: K.panel2, borderColor: K.line, borderWidth: 1, borderRadius: 8 },
  tile: { flex: 1, backgroundColor: K.panel2, borderRadius: 12, borderWidth: 1, borderColor: K.line, borderTopColor: K.top, paddingHorizontal: 8, paddingVertical: 6, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: 'rgba(148,163,184,0.10)' },
  barTrack: { height: 3, borderRadius: 2, backgroundColor: 'rgba(148,163,184,0.14)', marginTop: 4, marginRight: 8, overflow: 'hidden' },
  barFill: { height: 3, borderRadius: 2 },
  meterTrack: { flexDirection: 'row', gap: 2, marginTop: 4, marginRight: 6, height: 4 },
  meterSegment: { flex: 1, borderRadius: 1, backgroundColor: 'rgba(148,163,184,0.15)' },
  tick: { position: 'absolute', top: 0, color: K.faint, fontFamily: F.mono, fontSize: 8 },
  seg: { flexDirection: 'row', backgroundColor: 'rgba(11,17,30,0.7)', borderWidth: 1, borderColor: K.line, borderRadius: 10, padding: 2, gap: 2 },
  segB: { minHeight: 36, paddingHorizontal: 10, borderRadius: 8, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  segT: { color: K.sub, fontFamily: F.head, fontSize: 10, letterSpacing: 1 },
  chip: { borderWidth: 1, borderRadius: 999, backgroundColor: 'rgba(11,17,30,0.6)', paddingHorizontal: 6, paddingVertical: 3 },
  chipT: { fontFamily: F.label, fontSize: 8.5, letterSpacing: 0.8 },
  iconBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: K.line2, backgroundColor: K.panel2, alignItems: 'center', justifyContent: 'center' },
  pop: { position: 'absolute', right: 0, width: 150, backgroundColor: '#131C2E', borderWidth: 1, borderColor: K.line2, borderRadius: 12, padding: 6, gap: 2, zIndex: 20, elevation: 12 },
  popRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, minHeight: 36, borderRadius: 5 },
});
