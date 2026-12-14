/** Building blocks shared by the landscape cockpit and the landscape replay (same look, same hierarchy). */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { ACCENTS, K, SEM } from '../../cockpit/accent';
import { rpmStrip, ValueState } from '../../cockpit/replayModel';
import { setSettings, useSettings } from '../../telemetry/settings';
import { F } from '../../ui/theme';

export const TAB_FONT = F.head;

/** Thin segmented RPM strip, linear 0–7,000 rpm, with a white marker at the shift target. */
export function RpmStrip({ rpm, target, accent, n = 36, height = 12, dim }: { rpm: number | null; target: number; accent: string; n?: number; height?: number; dim?: boolean }) {
  const { segs, targetFrac } = rpmStrip(rpm, n, target);
  return (
    <View style={{ paddingTop: 4, opacity: dim ? 0.45 : 1 }} accessibilityLabel={`RPM ${rpm == null ? 'unknown' : Math.round(rpm)}, shift target ${target}`}>
      <View style={{ flexDirection: 'row', gap: 1.5, height }}>
        {segs.map((s, i) => (
          <View key={i} style={{ flex: 1, borderRadius: 1, backgroundColor: s.lit ? (s.zone === 'over' ? SEM.crit : s.zone === 'near' ? SEM.warn : accent) : s.zone === 'over' ? '#3A1416' : '#1D1F23' }} />
        ))}
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: `${targetFrac * 100}%`, top: 0, width: 2, marginLeft: -1, height: height + 6, backgroundColor: '#fff' }} />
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
      <View style={[x.gearBox, { borderColor: accent, width: 66 * scale + (gearSmall ? 16 : 0) }]} accessibilityLabel={`Gear ${gear}, ${gearSub}`}>
        <Text style={x.lab}>GEAR</Text>
        <Text style={[x.num, { color: accent, fontSize: (gearSmall ? 24 : 54) * scale, lineHeight: 58 * scale }]} numberOfLines={1}>{gear}</Text>
        <Text style={[x.lab, { fontSize: 7.5 }]}>{gearSub}</Text>
      </View>
    </View>
  );
}

const STATE_TEXT: Record<ValueState, string> = { measured: '', derived: '≈ ', stale: 'STALE ', unavailable: '', demo: 'SIM ' };
/** A small readout tile; its data state is shown in words, not only in colour. */
export function Tile({ label, value, unit, state, note, style }: { label: string; value: string; unit?: string; state: ValueState; note?: string; style?: ViewStyle }) {
  const off = state === 'unavailable';
  return (
    <View style={[x.tile, style, { opacity: state === 'stale' ? 0.5 : 1 }]}>
      <Text style={x.lab} numberOfLines={1}>{label}</Text>
      <Text style={[x.num, { fontSize: 19, color: off ? K.faint : K.text }]} numberOfLines={1}>{off ? '—' : value}{!off && unit ? <Text style={{ fontSize: 10, color: K.sub }}> {unit}</Text> : null}</Text>
      {(note || state !== 'measured') && <Text style={[x.note, state === 'demo' && { color: SEM.warn }]} numberOfLines={1}>{STATE_TEXT[state]}{note ?? (off ? 'no verified signal' : '')}</Text>}
    </View>
  );
}

/** One row of the right-hand context panel. */
export function Row({ label, value, unit, tag, state, tagColor }: { label: string; value: string; unit?: string; tag?: string; state: ValueState; tagColor?: string }) {
  const off = state === 'unavailable';
  return (
    <View style={[x.row, { opacity: state === 'stale' ? 0.5 : 1 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={x.lab} numberOfLines={1}>{label}</Text>
        {!!tag && <Text style={[x.note, tagColor ? { color: tagColor } : null]} numberOfLines={1}>{STATE_TEXT[state]}{tag}</Text>}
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
            style={[x.segB, size === 's' && { paddingHorizontal: 8, minHeight: 30 }, on && { backgroundColor: accent }]}>
            <Text style={[x.segT, on && { color: K.ink }]}>{o.label}</Text>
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
            <Pressable key={a.key} onPress={() => { setSettings({ accent: a.key }); setOpen(false); }} style={[x.popRow, cur === a.key && { backgroundColor: '#24272B' }]} accessibilityRole="button" accessibilityLabel={a.label}>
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
  gearBox: { borderWidth: 1.5, borderRadius: 8, backgroundColor: '#111214', alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
  tile: { flex: 1, backgroundColor: K.panel, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 5, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: '#1A1C1F' },
  seg: { flexDirection: 'row', backgroundColor: '#111214', borderRadius: 6, padding: 2, gap: 2 },
  segB: { minHeight: 36, paddingHorizontal: 10, borderRadius: 4, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  segT: { color: '#C9CCD1', fontFamily: F.head, fontSize: 10, letterSpacing: 1 },
  chip: { borderWidth: 1, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 3 },
  chipT: { fontFamily: F.label, fontSize: 8.5, letterSpacing: 0.8 },
  iconBtn: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, borderColor: K.line2, backgroundColor: '#111214', alignItems: 'center', justifyContent: 'center' },
  pop: { position: 'absolute', right: 0, width: 150, backgroundColor: '#16181B', borderWidth: 1, borderColor: '#2C2F34', borderRadius: 8, padding: 6, gap: 2, zIndex: 20, elevation: 12 },
  popRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, minHeight: 36, borderRadius: 5 },
});
