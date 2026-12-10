import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Line, Text as SvgText } from 'react-native-svg';
import { EngineerInsight, listTrips, TripSummary } from '../db/trips';
import { debriefTrip } from '../ai/raceEngineer';
import { useSettings } from '../telemetry/settings';
import { SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';

/** Race-engineer debrief (cached in trips.ai_debrief; generated on first open if missing). */
const CAT_COLOR: Record<EngineerInsight['category'], string> = { knock: '#8B5CF6', thermal: '#FF7A1A', shift: '#F5B800', boost: '#00E5FF', corner: '#10B981', bookmark: '#F5F5F5' };

export function DebriefCard({ trip, onShowMoment, max = 3 }: { trip: TripSummary; onShowMoment?: (i: EngineerInsight) => void; max?: number }) {
  const set = useSettings();
  const x = useS();
  const [d, setD] = useState<{ text: string; insights: EngineerInsight[]; model: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (force = false) => {
    setBusy(true);
    listTrips(false).then((recent) => debriefTrip(trip, recent, force)).then(setD).catch(() => undefined).finally(() => setBusy(false));
  };
  useEffect(() => { if (set.ai !== 'off' && !trip.short) run(); }, [trip.id]);
  if (set.ai === 'off' || trip.short) return null;
  return (
    <>
      <SectionTitle>AI DEBRIEF</SectionTitle>
      <View style={x.card}>
        {busy && !d ? <ActivityIndicator color={C.accent} /> : <Text style={x.body}>{d?.text ?? ''}</Text>}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
          <Text style={x.meta}>{d ? (d.model === 'rules' ? 'ON-DEVICE' : 'CLAUDE') : ''}{d?.error ? ' · cloud failed, used on-device' : ''}</Text>
          {set.ai === 'cloud' && <Text style={x.link} onPress={() => run(true)}>{busy ? '…' : 'REGENERATE'}</Text>}
        </View>
      </View>
      {(d?.insights ?? []).slice(0, max).map((ins) => (
        <View key={ins.id} style={[x.ins, { borderLeftColor: CAT_COLOR[ins.category] }]}>
          <Text style={[x.insCat, { color: CAT_COLOR[ins.category] }]}>{ins.category.toUpperCase()}</Text>
          <Text style={x.insT}>{ins.summary}</Text>
          {onShowMoment && (
            <Pressable onPress={() => onShowMoment(ins)} style={x.pill} hitSlop={6}>
              <Text style={x.pillT}>Show me this moment →</Text>
            </Pressable>
          )}
        </View>
      ))}
    </>
  );
}

/** Virtual dyno curves from clean 3rd/4th-gear pulls + upshift boost retention. */
export function DynoCard({ trip, width }: { trip: TripSummary; width: number }) {
  const x = useS();
  const u = useSettings().units;
  const pulls = (trip.pulls ?? []).filter((p) => p.curve.length >= 3);
  const br = trip.boostRetention ?? [];
  if (!pulls.length && !br.length) return null;
  const best = pulls.reduce<typeof pulls[number] | null>((a, p) => (!a || p.peakWhp > a.peakWhp ? p : a), null);
  const W = width - 28, H = 150;
  let paths: { whp: string; tq: string } | null = null;
  if (best) {
    const r0 = best.curve[0].rpm, r1 = best.curve[best.curve.length - 1].rpm;
    const max = Math.max(...best.curve.map((c) => Math.max(c.whp, c.tq))) * 1.1;
    const px = (r: number) => ((r - r0) / Math.max(1, r1 - r0)) * W, py = (v: number) => H - (v / max) * H;
    const mk = (k: 'whp' | 'tq') => best.curve.map((c, i) => `${i ? 'L' : 'M'}${px(c.rpm).toFixed(1)},${py(c[k]).toFixed(1)}`).join(' ');
    paths = { whp: mk('whp'), tq: mk('tq') };
  }
  const tqU = u === 'imperial' ? 'lb-ft' : 'Nm', tq = (v: number) => (u === 'imperial' ? v : Math.round(v / 0.737562));
  return (
    <>
      <SectionTitle>VIRTUAL DYNO</SectionTitle>
      <View style={x.card}>
        {best && paths ? (
          <>
            <Text style={x.big}>{best.peakWhp} <Text style={x.unit}>WHP @ {best.peakWhpRpm}</Text>   {tq(best.peakTq)} <Text style={x.unit}>{tqU} @ {best.peakTqRpm}</Text></Text>
            <Svg width={W} height={H + 16} style={{ marginTop: 8 }}>
              <Line x1={0} y1={H} x2={W} y2={H} stroke={C.line} />
              <Path d={paths.whp} stroke={C.accent} strokeWidth={2.5} fill="none" />
              <Path d={paths.tq} stroke={C.accent2} strokeWidth={2} fill="none" />
              <SvgText x={0} y={H + 14} fill={C.faint} fontSize={10}>{best.curve[0].rpm}</SvgText>
              <SvgText x={W} y={H + 14} fill={C.faint} fontSize={10} textAnchor="end">{best.curve[best.curve.length - 1].rpm} rpm</SvgText>
            </Svg>
            <Text style={x.meta}>{best.gear === 3 ? '3RD' : '4TH'} GEAR · {best.rpmFrom}–{best.rpmTo} RPM · QUALITY {Math.round(best.quality * 100)}%{best.corrected ? ' · SAE CORRECTED' : ''}</Text>
            <Text style={x.hint}>Road-dyno estimate (±5–8%). Compare runs on the same road and gear; label before/after mods in Garage.</Text>
          </>
        ) : <Text style={x.hint}>No clean 3rd/4th-gear full-throttle pull on this drive.</Text>}
        {br.length > 0 && (
          <View style={{ marginTop: 10 }}>
            <Text style={x.label}>UPSHIFT BOOST RETENTION</Text>
            {br.slice(0, 6).map((b, i) => (
              <Text key={i} style={x.row}>{b.from}→{b.to}   <Text style={{ color: b.ms < 700 ? C.good : b.ms < 1200 ? C.accent : C.hot }}>{b.ms} ms</Text>   dip {u === 'imperial' ? (b.dipKpa * 0.145).toFixed(1) + ' psi' : Math.round(b.dipKpa) + ' kPa'}</Text>
            ))}
          </View>
        )}
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', padding: 14 },
  body: { color: C.text, fontSize: 15, lineHeight: 22 },
  meta: { color: C.faint, fontFamily: F.label, fontSize: 11, letterSpacing: 1, marginTop: 6 },
  link: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 1 },
  big: { color: C.text, fontFamily: F.head, fontSize: 22 },
  unit: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  label: { color: C.dim, fontFamily: F.label, fontSize: 11, letterSpacing: 1, marginBottom: 4 },
  row: { color: C.text, fontFamily: F.mono, fontSize: 13, paddingVertical: 2 },
  ins: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderLeftWidth: 3, padding: 12, marginTop: 8 },
  insCat: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
  insT: { color: C.text, fontSize: 14, lineHeight: 20, marginTop: 4 },
  pill: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(245,184,0,0.12)', borderWidth: 1, borderColor: C.accent },
  pillT: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 0.5 },
}));
