import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, SectionTitle, Sparkline } from '../ui/components';
import { C } from '../ui/theme';
import { display, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { useEngine } from './useEngine';

/** Every parameter the car reported as supported, live. */
export function AllData() {
  const st = useEngine();
  const u = useUnits();
  const v = st.sample?.v ?? {};
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
      <Text style={a.h1}>All data</Text>
      <Text style={a.p}>
        {st.status === 'live' ? `${st.supported.length} parameters your car reports, plus phone sensors.` : 'Connect to see every parameter your car reports.'}
      </Text>
      {st.status === 'live' && (
        <>
          <SectionTitle>PHONE SENSORS</SectionTitle>
          <Row name="Lateral G" value={(st.sample?.gLat ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLat)} />
          <Row name="Longitudinal G" value={(st.sample?.gLon ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLon)} />
          <Row name="GPS" value={st.sample?.lat != null ? `${st.sample.lat.toFixed(5)}, ${st.sample.lon!.toFixed(5)}` : 'no fix'} unit="" />
          <SectionTitle>FROM THE CAR</SectionTitle>
          {st.supported.map((p) => {
            const val = v[p.key];
            const dsp = val != null ? display(val, p.unit, u) : { v: '…', unit: '' };
            return <Row key={p.key} name={p.name} value={dsp.v} unit={dsp.unit} spark={st.history.map((h) => h.v[p.key] ?? NaN).filter((x) => !isNaN(x))} />;
          })}
          <SectionTitle>TROUBLE CODES</SectionTitle>
          <View style={a.card}>
            <Text style={{ color: C.text }}>
              {st.dtcs == null ? 'Not read yet.' : st.dtcs.length ? st.dtcs.join('  ·  ') : 'No stored codes.'}
            </Text>
            <Button small kind="ghost" title="READ CODES" onPress={() => engine.readDtcs()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Row({ name, value, unit, spark }: { name: string; value: string; unit: string; spark?: number[] }) {
  return (
    <View style={a.row}>
      <Text style={a.name} numberOfLines={1}>{name}</Text>
      {spark && <Sparkline data={spark.slice(-60)} width={60} height={22} color={C.accent2} />}
      <Text style={a.val}>{value} <Text style={a.unit}>{unit}</Text></Text>
    </View>
  );
}

const a = StyleSheet.create({
  h1: { color: C.text, fontSize: 30, fontWeight: '900', marginBottom: 6 },
  p: { color: C.dim, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line, gap: 10 },
  name: { color: C.text, flex: 1, fontSize: 14 },
  val: { color: C.text, fontWeight: '700', fontSize: 15, minWidth: 90, textAlign: 'right', fontVariant: ['tabular-nums'] },
  unit: { color: C.dim, fontSize: 11, fontWeight: '600' },
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line },
});
