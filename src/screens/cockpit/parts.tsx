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
  if (rpm == null) hold.current = []; // no engine data: no peak marker either
  else if (rpm > 0) hold.current.push({ t: now, v: rpm });
  while (hold.current.length && now - hold.current[0].t > 2000) hold.current.shift();
  const peak = hold.current.reduce((m, x) => Math.max(m, x.v), 0);
  const frac = (r: number) => `${(Math.min(RPM_SCALE_MAX, Math.max(0, r)) / RPM_SCALE_MAX) * 100}%` as const;
  return (
    <View style={{ paddingTop: 4, opacity: dim ? 0.45 : 1 }} accessibilityLabel={`RPM ${rpm == null ? 'unknown' : Math.round(rpm)}, shift target ${target}`}>
      <View style={{ flexDirection: 'row', gap: 1.5, height, alignItems: 'flex-end' }}>
        {segs.map((sg, i) => (
          <View key={i} style={{
            flex: 1, borderRadius: 1, height: height * (0.42 + 0.58 * ((i + 1) / n)),
            backgroundColor: !sg.lit ? (sg.zone === 'over' ? '#2A1214' : '#1A1D23') : sg.zone === 'over' ? SEM.crit : sg.zone === 'near' ? accent : '#E6E8EC',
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
      <View style={[x.gearBox, { width: 66 * scale + (gearSmall ? 16 : 0) }]} accessibilityLabel={`Gear ${gear}, ${gearSub}`}>
        <Text style={x.lab}>GEAR</Text>
        <Text style={[x.num, { color: gear === '—' ? K.faint : accent, fontSize: (gearSmall ? 24 : 54) * scale, lineHeight: 62 * scale }]} numberOfLines={1}>{gear}</Text>
        <Text style={[x.lab, { fontSize: 7.5 }]} numberOfLines={1}>{gearSub}</Text>
      </View>
    </View>
  );
}

const STATE_TEXT: Record<ValueState, string> = { measured: '', derived: '≈ ', stale: 'STALE ', unavailable: '', demo: 'SIM ' };
/** Landscape cockpit instrument: speed and gear side by side with a hairline between them, values in the
 *  same tabular face as portrait Live. Positions never move with connection state (em dashes stand in). */
/** Speed + gear cluster. `shift` = a just-completed shift ("2 → 3") shown once beside the gear and faded by `fade` (1 → 0). */
export function Instrument({ speed, unit, gear, gearSub, accent, fill, shift, children }: { speed: string | null; unit: string; gear: string | null; gearSub?: string; accent: string; fill?: boolean; shift?: { from: number; to: number; fade: number } | null; children?: React.ReactNode }) {
  return (
    <View style={[x.inst, fill && { flex: 1, justifyContent: 'center' }]}>
      <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
        <View style={{ flex: 1 }}>
          <Text style={x.lab}>SPEED</Text>
          <Text style={[x.big, speed == null && x.bigOff]} numberOfLines={1} adjustsFontSizeToFit>{speed ?? '—'}</Text>
          <Text style={x.lab}>{unit.toUpperCase()}</Text>
        </View>
        <View style={{ width: 1, backgroundColor: K.line2, marginVertical: 4, marginHorizontal: 12 }} />
        <View style={{ width: 70 }} accessibilityLabel={`Gear ${gear ?? 'unknown'}${shift ? `, shifted ${shift.from} to ${shift.to}` : ''}`}>
          <Text style={x.lab}>GEAR</Text>
          <Text style={[x.big, { color: accent }, gear == null && x.bigOff]} numberOfLines={1}>{gear ?? '—'}</Text>
          {shift && shift.fade > 0.02
            ? <Text style={[x.lab, { color: accent, fontFamily: F.head, fontSize: 10, opacity: shift.fade }]} numberOfLines={1}>{shift.from} → {shift.to}</Text>
            : <Text style={x.lab} numberOfLines={1}>{gearSub ?? ' '}</Text>}
        </View>
      </View>
      {children}
    </View>
  );
}

/** Oil / coolant / intake in one strip with hairline dividers (fixed widths: 3-digit temps and labels fit). */
export function TempStrip({ items, bare }: { items: { label: string; value: string | null; unit: string; warn?: boolean; note?: string }[]; bare?: boolean }) {
  return (
    <View style={bare ? x.tempsBare : x.temps}>
      {items.map((it, i) => (
        <View key={it.label} style={[{ flex: 1, paddingHorizontal: bare ? 0 : 10, paddingVertical: bare ? 6 : 8, minWidth: 0 }, i > 0 && { borderLeftWidth: 1, borderLeftColor: K.line, paddingLeft: 10 }]}>
          <Text style={x.lab} numberOfLines={1}>{it.label}</Text>
          <Text style={[x.num, { fontSize: 18, marginTop: 2, color: it.value == null ? K.faint : it.warn ? SEM.crit : K.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {it.value ?? '—'}{it.value != null ? <Text style={{ fontSize: 9, color: K.sub }}> {it.unit}</Text> : null}
          </Text>
          {it.note ? <Text style={[x.note, { color: SEM.warn }]} numberOfLines={1}>{it.note}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** A small readout tile; its data state is shown in words, not only in colour. */
export function Tile({ label, value, unit, state, note, style }: { label: string; value: string; unit?: string; state: ValueState; note?: string; style?: ViewStyle }) {
  const off = state === 'unavailable';
  return (
    <View style={[x.tile, style, { opacity: state === 'stale' ? 0.5 : 1 }]}>
      <Text style={x.lab} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label}</Text>
      <Text style={[x.num, { fontSize: 19, color: off ? K.faint : K.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{off ? '—' : value}{!off && unit ? <Text style={{ fontSize: 9, color: K.sub }}> {unit}</Text> : null}</Text>
      {(note || state !== 'measured') && <Text style={[x.note, state === 'demo' && { color: SEM.warn }]} numberOfLines={1}>{STATE_TEXT[state]}{note ?? (off ? 'no verified signal' : '')}</Text>}
    </View>
  );
}

/** One row of the right-hand context panel. */
export function Row({ label, value, unit, tag, state, tagColor, detail, bar, accent }: { label: string; value: string; unit?: string; tag?: string; state: ValueState; tagColor?: string; detail?: boolean; bar?: number | null; accent?: string }) {
  const off = state === 'unavailable';
  // primary cards stay crisp: provenance (PIDs, formulas) shows only in detail views; signal state always shows
  const showTag = !!tag && (detail || !!tagColor || off);
  const stateWord = STATE_TEXT[state].trim();
  return (
    <View style={[x.row, { opacity: state === 'stale' ? 0.5 : 1 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={x.lab} numberOfLines={1}>{label}{stateWord && !showTag ? <Text style={{ color: state === 'demo' ? SEM.warn : K.faint }}>  {stateWord}</Text> : null}</Text>
        {showTag && <Text style={[x.note, tagColor ? { color: tagColor } : null]} numberOfLines={1}>{STATE_TEXT[state]}{tag}</Text>}
        {bar != null && !off && <View style={x.barTrack}><View style={[x.barFill, { width: `${Math.max(0, Math.min(1, bar)) * 100}%`, backgroundColor: accent ?? K.text }]} /></View>}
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
            style={[x.segB, size === 's' && { paddingHorizontal: 6, minHeight: 34 }, on && { backgroundColor: accent }]}>
            <Text style={[x.segT, size === 's' && { letterSpacing: 0.6 }, on && { color: K.ink }]} numberOfLines={1}>{o.label}</Text>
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
  inst: { backgroundColor: K.panel, borderRadius: 12, borderWidth: 1, borderColor: K.line, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8 },
  big: { color: K.text, fontFamily: F.head, fontSize: 72, lineHeight: 78, fontVariant: ['tabular-nums'] },
  bigOff: { color: K.faint, fontFamily: F.mono, fontSize: 34 },
  temps: { flexDirection: 'row', backgroundColor: K.panel, borderRadius: 12, borderWidth: 1, borderColor: K.line },
  tempsBare: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: K.line, marginTop: 8 },
  lab: { color: K.sub, fontFamily: F.label, fontSize: 8.5, letterSpacing: 1.1 },
  note: { color: K.faint, fontFamily: F.label, fontSize: 8, letterSpacing: 0.3 },
  num: { color: K.text, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  gearBox: { alignItems: 'flex-end', justifyContent: 'flex-end', paddingBottom: 2 },
  tile: { flex: 1, backgroundColor: '#12151B', borderRadius: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', paddingHorizontal: 8, paddingVertical: 6, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.04)' },
  barTrack: { height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginTop: 4, marginRight: 8, overflow: 'hidden' },
  barFill: { height: 2, borderRadius: 1 },
  tick: { position: 'absolute', top: 0, color: K.faint, fontFamily: F.mono, fontSize: 8 },
  seg: { flexDirection: 'row', backgroundColor: '#111214', borderRadius: 6, padding: 2, gap: 2 },
  segB: { minHeight: 36, paddingHorizontal: 10, borderRadius: 4, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  segT: { color: '#C9CCD1', fontFamily: F.head, fontSize: 10, letterSpacing: 1 },
  chip: { borderWidth: 1, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 3 },
  chipT: { fontFamily: F.label, fontSize: 8.5, letterSpacing: 0.8 },
  iconBtn: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, borderColor: K.line2, backgroundColor: '#111214', alignItems: 'center', justifyContent: 'center' },
  pop: { position: 'absolute', right: 0, width: 150, backgroundColor: '#16181B', borderWidth: 1, borderColor: '#2C2F34', borderRadius: 8, padding: 6, gap: 2, zIndex: 20, elevation: 12 },
  popRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, minHeight: 36, borderRadius: 5 },
});
