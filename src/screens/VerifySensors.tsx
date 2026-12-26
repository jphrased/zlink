import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { addSensorCheck, listSensorChecks, SensorCheck } from '../db/garage';
import { customChannels } from '../telemetry/custom';
import { engine } from '../telemetry/engine';
import { setSettings } from '../telemetry/settings';
import { verdict, verifiedSet, VERIFY_ITEMS, VerifyItem } from '../telemetry/sensorVerify';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { useEngine } from './useEngine';

/** ZLink's live value in the unit the factory gauge shows (US cluster units). */
function zlinkNow(item: VerifyItem, v: Record<string, number>, boostKpa: number | null): number | null {
  switch (item.key) {
    case 'boost': return boostKpa == null ? null : boostKpa * 0.145038;
    case 'turboSpd': { const r = v.turboSpd ?? v.turboRpm; return r == null ? null : r / 1000; }
    case 'voltage': return v.voltage ?? null;
    case 'oil': return v.oil == null ? null : v.oil * 1.8 + 32;
    case 'oilPress': return v.oilPress == null ? null : v.oilPress * 0.145038;
    default: return v[item.key] ?? null;
  }
}

/**
 * Data → Verify Sensors: read the factory gauge, type what it shows, and ZLink compares it with its own
 * reading from the same moment. Alerts for a slot channel (oil pressure) stay off until it matches.
 */
export function VerifySensors() {
  const a = useS();
  const st = useEngine();
  const [checks, setChecks] = useState<SensorCheck[]>([]);
  const refresh = () => listSensorChecks().then((c) => { setChecks(c); setSettings({ verifiedSensors: [...verifiedSet(c)] }); }).catch(() => undefined);
  useEffect(() => { refresh(); }, []);
  const v = st.sample?.v ?? {};
  return (
    <View style={a.card}>
      <Text style={a.hint}>Pair each reading with the factory gauge before trusting ZLink's alerts for it. Hold steady (idle or constant rpm), read the gauge, type the number, tap CHECK. Tolerances are ZLink's own because the gauges round and lag a little.</Text>
      {VERIFY_ITEMS.filter((item) => item.key !== 'oilPress' || v.oilPress != null || customChannels().some((c) => c.key === 'oilPress')).map((item) => <VerifyRow key={item.key} item={item} now={zlinkNow(item, v, st.sample?.boost ?? null)} last={checks.find((c) => c.channel === item.key) ?? null} onSaved={refresh} />)}
    </View>
  );
}

function VerifyRow({ item, now, last, onSaved }: { item: VerifyItem; now: number | null; last: SensorCheck | null; onSaved: () => void }) {
  const a = useS();
  const [dash, setDash] = useState('');
  const dp = item.unit === 'V' ? 2 : 1;
  const check = async () => {
    const g = parseFloat(dash);
    const vd = verdict(item, now, isFinite(g) ? g : null);
    if (vd == null) return;
    await addSensorCheck({ at: Date.now(), channel: item.key, zlinkValue: now, gaugeValue: g, unit: item.unit, source: engine.connectKind === 'sim' ? 'sim' : 'obd', verdict: vd, note: null }).catch(() => undefined);
    setDash('');
    onSaved();
  };
  const color = last?.verdict === 'match' ? C.good : last?.verdict === 'off' ? C.hot : C.faint;
  return (
    <View style={a.row}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={a.label}>{item.label}</Text>
        <Text style={[a.tag, { color, borderColor: color }]}>{last?.verdict === 'match' ? 'VERIFIED' : last?.verdict === 'off' ? 'DOESN\'T MATCH' : 'NOT CHECKED'}</Text>
      </View>
      <Text style={a.meta}>Gauge: {item.gauge}. Gates: {item.gates ?? 'nothing'}.</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
        <Text style={a.now}>ZLink {now == null ? '--' : now.toFixed(dp)} {item.unit}</Text>
        <TextInput value={dash} onChangeText={setDash} keyboardType="decimal-pad" placeholder="Dash shows" placeholderTextColor={C.faint} style={a.input} />
        <Button small kind="ghost" title="CHECK" onPress={check} />
      </View>
      {last && <Text style={a.meta}>Last: ZLink {last.zlinkValue?.toFixed(dp) ?? '--'} vs gauge {last.gaugeValue?.toFixed(dp) ?? '--'} {last.unit} on {new Date(last.at).toLocaleDateString()}{last.source === 'sim' ? ' (simulator)' : ''}</Text>}
      {now == null && <Text style={a.meta}>{item.key === 'oilPress' || item.key === 'turboSpd' ? 'No reading: needs a Mode 22 code assigned in the scanner below.' : 'No reading right now.'}</Text>}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14, marginTop: 10 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17 },
  row: { borderTopWidth: 1, borderColor: C.line, paddingTop: 10, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 14 },
  tag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  meta: { color: C.dim, fontSize: 12, marginTop: 4, lineHeight: 17 },
  now: { color: C.text, fontFamily: F.mono, fontSize: 13, minWidth: 110 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, color: C.text, paddingHorizontal: 10, paddingVertical: 6, fontSize: 15, flex: 1 },
}));
