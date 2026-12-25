import { roadSpeed } from '../telemetry/types';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { settings, useSettings } from '../telemetry/settings';
import { tireBand } from '../telemetry/derived';
import { setSettings } from '../telemetry/settings';
import { useEngineSel } from './useEngine';

const ORD = ['', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH', '9TH'];
const Q_COLOR = { smooth: '#00E676', ok: '#F5B800', rough: '#FF2A3C' } as const;

/**
 * Long-press the shift guide (or the gear box): manual SynchroRev override for this drive,
 * Auto (the car's S-Mode code, if mapped) → Forced ON (blip targets hidden) → Forced OFF (always shown).
 * Coaching only: replay never labels a shift "S-Mode assisted" from the override.
 */
export function cycleSmodeOverride() {
  const o = settings().smodeOverride;
  setSettings({ smodeOverride: o === 'auto' ? 'on' : o === 'on' ? 'off' : 'auto' });
}

/** Shift timing guide under the tach: SHIFT cue, rev-match target, or the last shift's grade. */
export function ShiftHud({ width, bare }: { width: number; /** inside the Live cue strip: no card of its own */ bare?: boolean }) {
  const st = useEngineSel((e) => e, 100);
  const u = useUnits();
  const x = useS();
  const h = st.shiftHud;
  const set = useSettings();
  const ov = set.smodeOverride;
  const smode = ov === 'on' ? 'SYNCHROREV ON · MANUAL' : ov === 'off' ? 'SYNCHROREV OFF · MANUAL' : h.smode == null ? 'S-MODE ? · HOLD' : h.smode ? 'SYNCHROREV ON' : 'SYNCHROREV OFF';
  let main: React.ReactNode;
  if (h.upshift) {
    main = <Text style={[x.hudMain, { color: C.good, textShadowColor: C.good }]}>▲ SHIFT NOW</Text>;
  } else if (h.revMatch) {
    main = (
      <Text style={[x.hudMain, { color: C.accent2, textShadowColor: C.accent2 }]}>
        ▼ {ORD[h.revMatch.gear]}  BLIP TO <Text style={{ fontFamily: F.mono }}>{Math.round(h.revMatch.rpm / 50) * 50}</Text>
      </Text>
    );
  } else if (h.last) {
    const c = Q_COLOR[h.last.quality];
    main = (
      <Text style={[x.hudMain, { color: c, textShadowColor: 'transparent', fontSize: 12 }]}>
        {h.last.from}→{h.last.to} {h.last.slip ? 'CLUTCH SLIP' : h.last.quality.toUpperCase()}
        <Text style={{ color: C.dim, fontFamily: F.monoMed }}>  {h.last.mismatchPct.toFixed(0)}% off</Text>
      </Text>
    );
  } else if (h.belowBlipSpeed && !h.smode) {
    main = <Text style={[x.hudMain, { color: C.faint, textShadowColor: 'transparent', fontSize: 11 }]}>NO BLIP TARGET BELOW {u === 'imperial' ? `${Math.round(set.blipMinKmh / 1.609)} MPH` : `${Math.round(set.blipMinKmh)} KM/H`}</Text>;
  } else main = <Text style={[x.hudMain, { color: C.faint, textShadowColor: 'transparent', fontSize: 12 }]}>SHIFT GUIDE READY</Text>;
  return (
    <Pressable onLongPress={cycleSmodeOverride} delayLongPress={450} style={[x.hud, { width }, bare && x.hudBare, h.upshift && { borderColor: C.good }, !!h.revMatch && { borderColor: h.revMatch.inWindow ? C.good : C.accent2 }]}>
      <View style={{ flex: 1 }}>{main}</View>
      <Text style={[x.hudTag, h.smode && { color: C.good, borderColor: C.good }, ov !== 'auto' && { borderStyle: 'dashed' }]}>{smode}</Text>
    </Pressable>
  );
}

/** VR30DDTT health: intercooler efficiency, Knock Guard, wastegate duty, boost taper. */
export function HealthCard({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 100);
  const u = useUnits();
  const x = useS();
  const v = st.sample?.v ?? {};
  const ic = st.ic, k = st.knock;
  const icCol = ic == null ? C.faint : ic.eff > 70 ? C.good : ic.eff > 50 ? C.accent : C.hot;
  const hasKnock = k.estimated ? v.timing != null : v.knock != null;
  const kCol = !hasKnock ? C.faint : k.retard >= 2 ? C.accent : C.text;
  return (
    <View style={[x.card, { width }]}>
      <Text style={x.cardT}>VR30DDTT HEALTH</Text>
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        <Cell l="INTERCOOLER" v={ic ? `${ic.eff.toFixed(0)}%` : '--'} c={icCol} sub={ic ? (ic.estimated ? 'EST.' : 'MEASURED') : 'NEEDS BOOST'} />
        <Cell l="KNOCK GUARD" v={hasKnock ? `${k.retard.toFixed(1)}°` : '--'} c={kCol} sub={k.estimated ? 'TIMING EST.' : 'ECU KNOCK'} />
        <Cell l="WASTEGATE" v={v.wgdc != null ? `${v.wgdc.toFixed(0)}%` : '--'} c={C.accent2} sub={v.wgdc != null ? 'DUTY' : 'NEEDS CODE'} />
        <Cell l="BOOST TAPER" v={v.map != null && st.taper > 3 ? `-${fmt.boost(st.taper, u).toFixed(1)}` : '--'} c={st.taper > 20 ? C.hot : st.taper > 10 ? C.accent : C.text} sub={fmt.boostUnit(u).toUpperCase()} />
      </View>
    </View>
  );
}

function Cell({ l, v, c, sub }: { l: string; v: string; c: string; sub: string }) {
  const x = useS();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={x.cellL}>{l}</Text>
      <Text style={[x.cellV, { color: c }]}>{v}</Text>
      <Text style={x.cellS}>{sub}</Text>
    </View>
  );
}

/** Four-corner TPMS dashboard: pressure and air temp per tire, coloured cold / optimal / hot / overheated. */
export function TireCard({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 100);
  const u = useUnits();
  const set = useSettings();
  const x = useS();
  const v = st.status === 'live' && !st.reconnecting ? st.sample?.v ?? {} : {};
  const has = ['fl', 'fr', 'rl', 'rr'].some((k) => v[`tp_${k}`] != null || v[`tt_${k}`] != null);
  const band = { cold: '#4D8DFF', ok: C.good, hot: '#FF8A1F', over: C.hot } as const;
  const tire = (k: string) => {
    const p = v[`tp_${k}`], t = v[`tt_${k}`], b = tireBand(t, set);
    const col = b ? band[b] : C.faint;
    const psi = p != null ? (u === 'imperial' ? p * 0.145038 : p / 100) : null;
    return (
      <View style={[x.tire, { borderColor: col, backgroundColor: col + '1A', shadowColor: col }]}>
        <Text style={[x.tireP, { color: col }]}>{psi != null ? psi.toFixed(u === 'imperial' ? 1 : 2) : '--'}</Text>
        <Text style={x.tireU}>{u === 'imperial' ? 'PSI' : 'BAR'}</Text>
        <Text style={[x.tireT, { color: col }]}>{t != null ? `${fmt.temp(t, u).toFixed(0)}${fmt.tempUnit(u)}` : '--'}</Text>
      </View>
    );
  };
  return (
    <View style={[x.card, { width }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={x.cardT}>TIRES</Text>
        <Text style={x.cellS}>{has ? 'COLD · OPTIMAL · HOT · OVER' : 'NO TPMS READING'}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1, gap: 10 }}>{tire('fl')}{tire('rl')}</View>
        <Svg width={44} height={110} viewBox="0 0 44 110">
          <Rect x={8} y={4} width={28} height={102} rx={12} stroke={C.line} strokeWidth={1.5} fill="rgba(255,255,255,0.03)" />
          <Path d="M12 30h20M12 78h20" stroke={C.line} strokeWidth={1.5} />
          <Path d="M22 10l-5 8h10z" fill={C.accent} />
        </Svg>
        <View style={{ flex: 1, gap: 10 }}>{tire('fr')}{tire('rr')}</View>
      </View>
    </View>
  );
}

/** Stealth mode: near-black screen, big dim speed and gear only. OLED pixels stay off; the UI redraws 4×/s. */
export function Stealth({ alerts }: { alerts: { text: string; color: string }[] }) {
  const st = useEngineSel((e) => e, 100);
  const u = useUnits();
  const x = useS();
  const s = st.sample;
  return (
    <Pressable style={x.stealth} onLongPress={() => setSettings({ stealth: false })}>
      <Text style={x.stSpeed}>{s ? Math.round(fmt.speed(roadSpeed(s), u)) : '--'}</Text>
      <Text style={x.stUnit}>{fmt.speedUnit(u).toUpperCase()} · GEAR {s?.gear ?? 'N'}</Text>
      {st.recording && <Text style={x.stRec}>● REC</Text>}
      {st.reconnecting && <Text style={[x.stRec, { color: C.accent }]}>RECONNECTING…</Text>}
      {alerts.map((a, i) => <Text key={i} style={[x.stAlert, { color: a.color }]}>{a.text}</Text>)}
      <Text style={x.stHint}>Stealth mode · logging continues · long-press to exit</Text>
    </Pressable>
  );
}

const glass = { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight } as const;
const useS = themed(() => StyleSheet.create({
  hud: { ...glass, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 9, marginTop: 4 },
  hudBare: { borderWidth: 0, borderColor: 'transparent', backgroundColor: 'transparent', marginTop: 0, paddingVertical: 7, shadowOpacity: 0, elevation: 0 },
  hudMain: { fontFamily: F.head, fontSize: 15, letterSpacing: 1.2, textShadowRadius: 10 },
  hudTag: { color: C.dim, fontFamily: F.label, fontSize: 9, letterSpacing: 1.2, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  card: { ...glass, padding: 12, marginTop: 12 },
  cardT: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2 },
  cellL: { color: C.dim, fontSize: 8, fontFamily: F.label, letterSpacing: 1 },
  cellV: { fontSize: 18, fontFamily: F.mono, marginTop: 3, fontVariant: ['tabular-nums'] },
  cellS: { color: C.faint, fontSize: 7.5, fontFamily: F.label, letterSpacing: 1, marginTop: 1 },
  tire: { borderWidth: 1.5, borderRadius: 12, paddingVertical: 8, alignItems: 'center', shadowOpacity: 0.5, shadowRadius: 8 },
  tireP: { fontFamily: F.mono, fontSize: 20, fontVariant: ['tabular-nums'] },
  tireU: { color: C.dim, fontFamily: F.label, fontSize: 8, letterSpacing: 1.2 },
  tireT: { fontFamily: F.monoMed, fontSize: 11, marginTop: 2 },
  stealth: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 24 },
  stSpeed: { color: 'rgba(255,255,255,0.35)', fontFamily: F.head, fontSize: 120, lineHeight: 130 },
  stUnit: { color: 'rgba(255,255,255,0.22)', fontFamily: F.label, fontSize: 12, letterSpacing: 3 },
  stRec: { color: 'rgba(255,42,60,0.6)', fontFamily: F.mono, fontSize: 11, marginTop: 16 },
  stAlert: { fontFamily: F.label, fontSize: 13, marginTop: 14, textAlign: 'center', opacity: 0.8 },
  stHint: { position: 'absolute', bottom: 18, color: 'rgba(255,255,255,0.15)', fontFamily: F.label, fontSize: 10 },
}));
