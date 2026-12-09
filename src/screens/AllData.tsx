import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Chips, SectionTitle, Sparkline } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { display, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { customChannels, CustomChannel, evalFormula, saveCustomChannels } from '../telemetry/custom';
import { SLOTS } from '../telemetry/derived';
import { useEngine } from './useEngine';

const MODULES = [
  { key: '7E0', label: 'Engine 7E0' }, { key: '7E1', label: 'Trans 7E1' }, { key: '7E2', label: '7E2' }, { key: '7E3', label: '7E3' },
] as const;

/** Every parameter the car reported as supported, live, plus the Mode 22 scanner. */
export function AllData() {
  const st = useEngine();
  const u = useUnits();
  const a = useS();
  const [channels, setChannels] = useState(customChannels());
  const v = st.sample?.v ?? {};
  const remove = (key: string) => { const c = channels.filter((x) => x.key !== key); saveCustomChannels(c); setChannels(c); };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <Text style={a.h1}>All data</Text>
      <Text style={a.p}>
        {st.status === 'live' ? `${st.supported.length} standard parameters your car reports, plus phone sensors and your custom channels. ${st.hz.toFixed(0)} Hz on the fast channels.` : 'Connect to see every parameter your car reports.'}
      </Text>
      {st.status === 'live' && (
        <>
          <SectionTitle>PHONE SENSORS</SectionTitle>
          <Row name="Lateral G" value={(st.sample?.gLat ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLat)} />
          <Row name="Longitudinal G" value={(st.sample?.gLon ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLon)} />
          <Row name="Calculated gear" value={st.sample?.gear ? String(st.sample.gear) : 'N'} unit="" />
          <Row name="GPS" value={st.sample?.lat != null ? `${st.sample.lat.toFixed(5)}, ${st.sample.lon!.toFixed(5)}` : 'no fix'} unit="" />
          <Row name="Altitude" value={st.sample?.alt != null ? st.sample.alt.toFixed(0) : '--'} unit="m" />

          {channels.length > 0 && <SectionTitle>CUSTOM CHANNELS (MODE 22)</SectionTitle>}
          {channels.map((c) => (
            <Pressable key={c.key} onLongPress={() => remove(c.key)}>
              <Row name={`${c.name}  ·  ${c.header}:${c.did.toString(16).toUpperCase()}`} value={v[c.key] != null ? v[c.key].toFixed(1) : '…'} unit={c.unit}
                spark={st.history.map((h) => h.v[c.key] ?? NaN).filter((x) => !isNaN(x))} />
            </Pressable>
          ))}
          {channels.length > 0 && <Text style={a.small}>Long-press a custom channel to remove it.</Text>}

          <SectionTitle>FROM THE CAR (STANDARD OBD-II)</SectionTitle>
          {st.supported.map((p) => {
            const val = v[p.key];
            const dsp = val != null ? display(val, p.unit, u) : { v: '…', unit: '' };
            return <Row key={p.key} name={p.name} value={dsp.v} unit={dsp.unit} spark={st.history.map((h) => h.v[p.key] ?? NaN).filter((x) => !isNaN(x))} />;
          })}

          <SectionTitle>TROUBLE CODES</SectionTitle>
          <View style={a.card}>
            <Text style={{ color: C.text }}>{st.dtcs == null ? 'Not read yet.' : st.dtcs.length ? st.dtcs.join('  ·  ') : 'No stored codes.'}</Text>
            <Button small kind="ghost" title="READ CODES" onPress={() => engine.readDtcs()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />
          </View>

          <Scanner onAdd={(c) => { const next = [...channels.filter((x) => x.key !== c.key), c]; saveCustomChannels(next); setChannels(next); }} />
        </>
      )}
    </ScrollView>
  );
}

type Hit = { did: number; bytes: number[] };

/**
 * Mode 22 scanner: asks a module for each DID in a range and lists the ones that
 * answer. Use it parked, engine running, to hunt for oil pressure, knock, wastegate
 * duty, transmission temp, etc.: rev the engine or let it warm and watch which values move.
 */
function Scanner({ onAdd }: { onAdd: (c: CustomChannel) => void }) {
  const a = useS();
  const [mod, setMod] = useState<string>('7E0');
  const [start, setStart] = useState('1100');
  const [end, setEnd] = useState('11FF');
  const [hits, setHits] = useState<Hit[]>([]);
  const [progress, setProgress] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  const [adding, setAdding] = useState<Hit | null>(null);
  const [name, setName] = useState('');
  const [formula, setFormula] = useState('A');
  const [unit, setUnit] = useState('');
  const [slot, setSlot] = useState('custom');

  const run = async () => {
    const s = parseInt(start, 16), e = parseInt(end, 16);
    if (!(s >= 0 && e >= s && e <= 0xffff && e - s <= 4096)) { setProgress('Enter a hex range of up to 4096 DIDs, e.g. 1100 to 11FF.'); return; }
    stop.current = false;
    setBusy(true);
    setHits([]);
    try {
      await engine.pause(async (elm) => {
        for (let did = s; did <= e && !stop.current; did++) {
          if (did % 8 === 0) setProgress(`Scanning ${mod}:${did.toString(16).toUpperCase()}…`);
          const b = await elm.query22(did, mod).catch(() => null);
          if (b && b.length) setHits((h) => [...h, { did, bytes: b }]);
        }
      });
      setProgress(stop.current ? 'Stopped.' : 'Done.');
    } catch (err: any) { setProgress(err?.message ?? 'Scan failed'); }
    setBusy(false);
  };
  const reread = async (h: Hit) => {
    const b = await engine.pause((elm) => elm.query22(h.did, mod)).catch(() => null);
    if (b) setHits((hs) => hs.map((x) => (x.did === h.did ? { ...x, bytes: b } : x)));
  };

  return (
    <>
      <SectionTitle>ENHANCED PID SCANNER (MODE 22)</SectionTitle>
      <View style={a.card}>
        <Text style={a.p}>Nissan keeps turbo-health data (oil pressure, knock retard, wastegate duty, transmission temp) behind its own codes that aren't published for the RZ34. Scan while parked with the engine running, then re-read a hit while revving or warming up to see what it tracks. Live polling pauses during a scan.</Text>
        <Text style={[a.small, { marginBottom: 8 }]}>Waiting on codes: {SLOTS.filter((x) => !customChannels().some((c) => c.key === x.key)).map((x) => x.key).join(', ') || 'none'}. Until then ZLink estimates knock, intercooler and slip, and shows "needs code" for the rest.</Text>
        <Chips value={mod} options={MODULES.map((m) => ({ key: m.key, label: m.label }))} onChange={setMod} />
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' }}>
          <TextInput value={start} onChangeText={setStart} style={a.input} autoCapitalize="characters" maxLength={4} placeholder="1100" placeholderTextColor={C.faint} />
          <Text style={{ color: C.dim }}>to</Text>
          <TextInput value={end} onChangeText={setEnd} style={a.input} autoCapitalize="characters" maxLength={4} placeholder="11FF" placeholderTextColor={C.faint} />
          <Button small title={busy ? 'STOP' : 'SCAN'} kind={busy ? 'danger' : 'primary'} onPress={() => (busy ? (stop.current = true) : run())} />
        </View>
        {!!progress && <Text style={a.small}>{progress} {hits.length ? `${hits.length} found.` : ''}</Text>}
      </View>
      {hits.map((h) => (
        <View key={h.did} style={a.hit}>
          <View style={{ flex: 1 }}>
            <Text style={a.hitDid}>{mod}:{h.did.toString(16).toUpperCase().padStart(4, '0')}</Text>
            <Text style={a.hitBytes}>{h.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}  ({h.bytes.slice(0, 4).join(', ')})</Text>
          </View>
          <Button small kind="ghost" title="RE-READ" onPress={() => reread(h)} />
          <Button small kind="ghost" title="ADD" onPress={() => { setAdding(h); setName(''); setFormula('A'); setUnit(''); setSlot('custom'); }} />
        </View>
      ))}
      {adding && (
        <View style={a.card}>
          <Text style={a.cardTitle}>New channel from {mod}:{adding.did.toString(16).toUpperCase()}</Text>
          <Text style={a.small}>Use it for (feeds that feature on the Live and Trip screens):</Text>
          <View style={{ marginTop: 6 }}>
            <Chips value={slot} options={[{ key: 'custom', label: 'Just show it' }, ...SLOTS.map((x) => ({ key: x.key, label: x.name.replace(/ \(.*\)/, '') }))]}
              onChange={(k) => { setSlot(k); const sl = SLOTS.find((x) => x.key === k); if (sl) { setName(sl.name); setUnit(sl.unit); } }} />
          </View>
          <TextInput value={name} onChangeText={setName} placeholder="Name, e.g. Oil pressure" placeholderTextColor={C.faint} style={[a.input, a.wide]} />
          <TextInput value={formula} onChangeText={setFormula} placeholder="Formula using A B C D, e.g. (A*256+B)/10" placeholderTextColor={C.faint} style={[a.input, a.wide]} autoCapitalize="characters" />
          <TextInput value={unit} onChangeText={setUnit} placeholder="Unit, e.g. psi" placeholderTextColor={C.faint} style={[a.input, a.wide]} />
          <Text style={a.small}>Preview with current bytes: {String(evalFormula(formula.toUpperCase(), adding.bytes) ?? 'invalid formula')}</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Button small title="SAVE CHANNEL" onPress={() => {
              if (!name.trim() || evalFormula(formula.toUpperCase(), adding.bytes) == null) return;
              onAdd({ key: slot !== 'custom' ? slot : `c_${mod}_${adding.did}`, name: name.trim(), header: mod, did: adding.did, formula: formula.toUpperCase(), unit: unit.trim() });
              setAdding(null);
            }} />
            <Button small kind="ghost" title="CANCEL" onPress={() => setAdding(null)} />
          </View>
        </View>
      )}
    </>
  );
}

function Row({ name, value, unit, spark }: { name: string; value: string; unit: string; spark?: number[] }) {
  const a = useS();
  return (
    <View style={a.row}>
      <Text style={a.name} numberOfLines={1}>{name}</Text>
      {spark && <Sparkline data={spark.slice(-120)} width={60} height={22} color={C.accent2} />}
      <Text style={a.val}>{value} <Text style={a.unit}>{unit}</Text></Text>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 26, fontFamily: F.head, letterSpacing: 2, marginBottom: 6 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  small: { color: C.faint, fontSize: 12, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line, gap: 10 },
  name: { color: C.text, flex: 1, fontSize: 14 },
  val: { color: C.text, fontFamily: F.mono, fontSize: 15, minWidth: 90, textAlign: 'right', fontVariant: ['tabular-nums'] },
  unit: { color: C.dim, fontSize: 11, fontFamily: F.monoMed },
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 6 },
  cardTitle: { color: C.text, fontFamily: F.label, fontSize: 15, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, color: C.text, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, minWidth: 74, fontVariant: ['tabular-nums'] },
  wide: { marginTop: 8, alignSelf: 'stretch' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  hitDid: { color: C.accent, fontFamily: F.label },
  hitBytes: { color: C.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
}));
