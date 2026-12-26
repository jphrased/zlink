import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { RoadRun, SameRoad } from '../../packages/telemetry-core/src/roads';
import { roadsOf } from '../telemetry/sameRoad';
import { SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Trip > Overview: this drive against the last time on the same road. Nothing at all when there is no such time. */
export function SameRoadCard({ tripId }: { tripId: number }) {
  const [r, setR] = useState<SameRoad | null>(null);
  const u = useUnits();
  const x = useS();
  useEffect(() => {
    let on = true;
    setR(null);
    void roadsOf([tripId]).then(([hit]) => { if (on) setR(hit ?? null); });
    return () => { on = false; };
  }, [tripId]);
  if (!r) return null;
  const sameDay = day(r.now.at) === day(r.last.at);
  const rows: [string, (q: RoadRun) => string][] = [
    ['Time without stops', (q) => mmss(q.movingSec)],
    ['Top speed', (q) => `${fmt.speed(q.topKmh, u).toFixed(0)} ${fmt.speedUnit(u)}`],
  ];
  if (r.now.boostKpa != null && r.last.boostKpa != null) rows.push(['Peak boost', (q) => `${fmt.boost(q.boostKpa!, u).toFixed(1)} ${fmt.boostUnit(u)}`]);
  return (
    <>
      <SectionTitle>SAME ROAD AS LAST TIME</SectionTitle>
      <View style={x.card}>
        <View style={x.row}>
          <Text style={[x.k, { flex: 1.4 }]}>{fmt.dist(r.km, u).toFixed(1)} {fmt.distUnit(u)} shared</Text>
          <Text style={x.h}>THIS DRIVE</Text>
          <Text style={x.h}>{sameDay ? 'EARLIER' : day(r.last.at).toUpperCase()}</Text>
        </View>
        {rows.map(([k, get]) => (
          <View key={k} style={x.row}>
            <Text style={[x.k, { flex: 1.4 }]}>{k}</Text>
            <Text style={x.v}>{get(r.now)}</Text>
            <Text style={[x.v, { color: C.dim }]}>{get(r.last)}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5 },
  k: { color: C.dim, fontSize: 13 },
  h: { flex: 1, textAlign: 'right', color: C.faint, fontFamily: F.label, fontSize: 11, letterSpacing: 1 },
  v: { flex: 1, textAlign: 'right', color: C.text, fontFamily: F.head, fontSize: 16 },
}));
