import { Diagnostics, DriveBlackBox, ReadinessTimeline } from './Diagnostics';
import { VerifySensors } from './VerifySensors';
import { decodeHex, HexCandidate, HexSuggestion } from '../ai/raceEngineer';
import { captureHex } from '../obd/hexCapture';
import { setSettings, useSettings } from '../telemetry/settings';
import { demoteTile, promoteTile } from '../telemetry/liveTiles';
import { fmtAge } from '../telemetry/tripFilter';
import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { HealthCard, TireCard } from './LiveWidgets';
import { Button, Chips, ScreenHeader, SectionTitle, Sparkline } from '../ui/components';
import { SensorCards } from './SensorCards';
import { C, F, themed } from '../ui/theme';
import { display, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { customChannels, CustomChannel, evalFormula, saveCustomChannels } from '../telemetry/custom';
import { parseChannelExport } from '../../packages/telemetry-core/src/mode22';
import { saveHexCapture } from '../db/trips';
import { SLOTS } from '../telemetry/derived';
import { useEngine } from './useEngine';
import { groupReadings, healthSummary, readingAge } from '../telemetry/dataGroups';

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
  const W = Math.min(useWindowDimensions().width, 520);
  const set = useSettings();
  const remove = (key: string) => { const c = channels.filter((x) => x.key !== key); saveCustomChannels(c); setChannels(c); if (set.liveTiles.includes(key)) setSettings({ liveTiles: demoteTile(set.liveTiles, key) }); };
  // entry points: Diagnostics and Advanced Sensors scroll to their sections
  const scroll = useRef<any>(null);
  const pos = useRef<{ diag: number; adv: number }>({ diag: 0, adv: 0 });
  const go = (k: 'diag' | 'adv') => scroll.current?.scrollTo({ y: Math.max(0, pos.current[k] - 8), animated: true });
  const health = healthSummary({ status: st.reconnecting ? 'reconnecting' : st.status, phoneOnly: engine.connectKind === 'phone', sim: engine.connectKind === 'sim', mil: st.mil, dtcs: st.dtcs, pending: st.dtcPending, permanent: st.dtcPermanent });
  const toggleTile = (key: string) => setSettings({ liveTiles: set.liveTiles.includes(key) ? demoteTile(set.liveTiles, key) : promoteTile(set.liveTiles, key) });
  return (
    <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="DATA" sub={st.status === 'live' ? `${st.supported.length} PIDS · ${st.hz.toFixed(0)} HZ FAST CHANNELS` : 'OFFLINE · READINGS SHOW --'} />
      {/* health first: faults lead; no adapter, not read yet and "read, no fault" stay distinct */}
      <View style={a.health} accessibilityLabel="Vehicle health">
        <Text style={a.healthK}>HEALTH</Text>
        {health.map((h) => (
          <View key={h.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: h.level === 'fault' ? C.hot : h.level === 'ok' ? C.good : C.faint }} />
            <Text style={[a.healthT, h.level === 'fault' && { color: C.hot }]}>{h.text}</Text>
          </View>
        ))}
        {st.status === 'live' && engine.connectKind !== 'phone' && (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Button small kind="ghost" title="DIAGNOSTICS ›" onPress={() => go('diag')} />
            <Button small kind="ghost" title="ADVANCED SENSORS ›" onPress={() => go('adv')} />
          </View>
        )}
      </View>
      <SensorCards width={W - 32} />
      <Text style={[a.h1, { marginTop: 18 }]}>All data</Text>
      <Text style={a.p}>
        {st.status === 'live' ? `${st.supported.length} standard parameters your car reports, plus phone sensors and your custom channels. ${st.hz.toFixed(0)} Hz on the fast channels.` : 'Connect to see every parameter your car reports.'}
      </Text>
      {st.status === 'live' && (
        <>
          <HealthCard width={W - 32} />
          <TireCard width={W - 32} />
          <SectionTitle>PHONE SENSORS</SectionTitle>
          <Row name="Lateral G" value={(st.sample?.gLat ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLat)} />
          <Row name="Longitudinal G" value={(st.sample?.gLon ?? 0).toFixed(2)} unit="g" spark={st.history.map((h) => h.gLon)} />
          <Row name="Calculated gear" value={engine.connectKind === 'phone' ? '-- (needs rpm)' : st.sample?.gear ? String(st.sample.gear) : 'N'} unit="" />
          <Row name="GPS" value={st.sample?.lat != null ? `${st.sample.lat.toFixed(5)}, ${st.sample.lon!.toFixed(5)}` : 'no fix'} unit="" />
          <Row name="Altitude" value={st.sample?.alt != null ? st.sample.alt.toFixed(0) : '--'} unit="m" />

          {channels.length > 0 && <SectionTitle>CUSTOM CHANNELS (MODE 22)</SectionTitle>}
          {channels.map((c) => {
            const lg = engine.lastGood(c.key);
            const stale = lg != null && lg.ageMs > 3000;
            const onTile = set.liveTiles.includes(c.key);
            return (
              <Pressable key={c.key} onLongPress={() => remove(c.key)}>
                <Row name={`${c.name}  ·  ${c.header}:${c.did.toString(16).toUpperCase()}`} value={v[c.key] != null && !stale ? v[c.key].toFixed(1) : lg ? lg.v.toFixed(1) : '…'} unit={c.unit}
                  spark={st.history.map((h) => h.v[c.key] ?? NaN).filter((x) => !isNaN(x))} />
                <View style={a.chRow}>
                  <Text style={[a.small, { marginTop: 0, flex: 1, color: stale ? C.accent : C.faint }]}>{stale ? `No reply · last good ${lg!.v.toFixed(1)} ${c.unit}, ${fmtAge(lg!.ageMs)}` : lg ? 'Live' : 'Waiting for the first reply'}{set.verifiedSensors.includes(c.key) ? ' · verified' : ''}</Text>
                  <Button small kind="ghost" title={onTile ? 'ON LIVE ✓' : 'PROMOTE TO LIVE TILE'} onPress={() => toggleTile(c.key)} />
                </View>
              </Pressable>
            );
          })}
          {channels.length > 0 && <Text style={a.small}>Long-press a custom channel to remove it.</Text>}

          {/* every standard PID the car answered, grouped; each row names its source PID and the reading's age */}
          {groupReadings(st.supported).map((g) => (
            <React.Fragment key={g.group}>
              <SectionTitle>{g.group.toUpperCase()} · STANDARD OBD-II</SectionTitle>
              {g.items.map((p) => {
                const val = v[p.key];
                const age = readingAge(engine.lastGood(p.key)?.ageMs);
                const dsp = val != null ? display(val, p.unit, u) : { v: '…', unit: '' };
                const name = p.key === 'iat' && set.verifiedSensors.includes('cact') ? `${p.name} (not charge air)` : p.name;
                return <Row key={p.key} name={name} value={dsp.v} unit={dsp.unit} sub={`PID ${p.pid.toString(16).toUpperCase().padStart(2, '0')} · ${engine.connectKind === 'sim' ? 'simulated' : 'measured'} · ${age.text}`} subWarn={age.stale} spark={st.history.map((h) => h.v[p.key] ?? NaN).filter((x) => !isNaN(x))} />;
              })}
            </React.Fragment>
          ))}

          <View onLayout={(e) => { pos.current.diag = e.nativeEvent.layout.y; }}>
            <SectionTitle>DIAGNOSTICS · TROUBLE CODES</SectionTitle>
          </View>
          <Diagnostics />

          <View onLayout={(e) => { pos.current.adv = e.nativeEvent.layout.y; }}>
            <SectionTitle>ADVANCED SENSORS · VERIFY</SectionTitle>
          </View>
          <VerifySensors />

          <Scanner onAdd={(c) => { const next = [...channels.filter((x) => x.key !== c.key), c]; saveCustomChannels(next); setChannels(next); }} />
        </>
      )}
      <SectionTitle>FROM ZLINK STUDIO</SectionTitle>
      <StudioImport onAdd={(cs) => { const keys = new Set(cs.map((c) => c.key)); const next = [...channels.filter((x) => !keys.has(x.key)), ...cs]; saveCustomChannels(next); setChannels(next); }} />
      <SectionTitle>DRIVE BLACK BOX</SectionTitle>
      <DriveBlackBox />
      <SectionTitle>EMISSIONS READINESS</SectionTitle>
      <ReadinessTimeline />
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
  const [dec, setDec] = useState<{ did: number; progress: number; candidates?: HexCandidate[]; suggestions?: HexSuggestion[] | null; error?: string } | null>(null);
  const decode = async (h: Hit) => {
    setDec({ did: h.did, progress: 0 });
    try {
      const cap = await engine.pause((elm) => captureHex(elm, mod, h.did, 15000, (f) => setDec((d) => (d && d.did === h.did ? { ...d, progress: f } : d))));
      saveHexCapture(cap, engine.state.tripId).catch(() => undefined); // kept for ZLink Studio's Mode 22 Lab
      if (cap.frames.length < 8) { setDec({ did: h.did, progress: 1, candidates: [], suggestions: null, error: 'The module stopped answering during the capture.' }); return; }
      const r = await decodeHex(cap, (f) => evalFormula(f.toUpperCase(), cap.frames[cap.frames.length - 1].bytes) != null);
      setDec({ did: h.did, progress: 1, ...r });
    } catch (err: any) { setDec({ did: h.did, progress: 1, candidates: [], suggestions: null, error: err?.message ?? 'Capture failed' }); }
  };
  const applySuggestion = (h: Hit, x: { formula: string; name?: string; unit?: string; slot?: string | null }) => {
    setAdding(h); setFormula(x.formula.toUpperCase()); setName(x.name ?? ''); setUnit(x.unit ?? ''); setSlot(x.slot ?? 'custom');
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
          <Button small kind="ghost" title={dec?.did === h.did && dec.progress < 1 ? `${Math.round(dec.progress * 100)}%` : 'DECODE'} onPress={() => decode(h)} />
          <Button small kind="ghost" title="ADD" onPress={() => { setAdding(h); setName(''); setFormula('A'); setUnit(''); setSlot('custom'); }} />
        </View>
      ))}
      {dec && dec.progress >= 1 && (() => {
        const h = hits.find((x) => x.did === dec.did);
        if (!h) return null;
        const conf = (c: HexCandidate) => (c.r == null ? 'low' : Math.abs(c.r) >= 0.98 ? 'high' : 'medium');
        return (
          <View style={a.card}>
            <Text style={a.cardTitle}>Decoder · {mod}:{dec.did.toString(16).toUpperCase().padStart(4, '0')}</Text>
            {dec.error && <Text style={[a.small, { color: C.hot }]}>{dec.error}</Text>}
            <Text style={a.small}>ON THE PHONE: each changing byte checked against rpm, coolant, speed, throttle, oil temp and manifold pressure captured at the same time.</Text>
            {!dec.candidates?.length && <Text style={a.p}>Nothing in this reply changed during the capture. Try again while revving or warming up.</Text>}
            {dec.candidates?.map((c, i) => (
              <View key={`c${i}`} style={a.hit}>
                <View style={{ flex: 1 }}>
                  <Text style={a.hitDid}>{c.bytes} → {c.formula}</Text>
                  <Text style={a.hitBytes}>{c.matches ? `tracks ${c.matches} (r = ${c.r}) · ${conf(c)} confidence` : `changes (${c.min}–${c.max}) but matches nothing known · low confidence`}</Text>
                </View>
                <Button small kind="ghost" title="USE" onPress={() => applySuggestion(h, { formula: c.formula })} />
              </View>
            ))}
            {dec.suggestions === null && !dec.error && <Text style={a.small}>Turn on cloud AI in Garage (your own Claude key) to also get names and slot suggestions. Only the byte statistics are sent, never location.</Text>}
            {!!dec.suggestions?.length && <Text style={[a.small, { color: C.accent }]}>CLAUDE SUGGESTS (formulas re-checked on the phone)</Text>}
            {dec.suggestions?.map((x, i) => (
              <View key={`s${i}`} style={a.hit}>
                <View style={{ flex: 1 }}>
                  <Text style={a.hitDid}>{x.name} · {x.formula} {x.unit}</Text>
                  <Text style={a.hitBytes}>{x.confidence.toUpperCase()} confidence{x.slot ? ` · fills ${x.slot}` : ''} · {x.why}</Text>
                </View>
                <Button small kind="ghost" title="USE" onPress={() => applySuggestion(h, x)} />
              </View>
            ))}
            <Text style={a.small}>Suggestions are guesses until you check them against a gauge (Verify Sensors above).</Text>
          </View>
        );
      })()}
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

/** Paste a channel that ZLink Studio's Mode 22 Lab validated on the PC ("Copy for phone"). */
function StudioImport({ onAdd }: { onAdd: (c: CustomChannel[]) => void }) {
  const a = useS();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <View style={a.card}>
      <Text style={a.cardTitle}>Import from ZLink Studio</Text>
      <Text style={a.small}>In Studio's Mode 22 Lab press COPY FOR PHONE, then paste here (Link to Windows can share the clipboard).</Text>
      <TextInput value={text} onChangeText={(t) => { setText(t); setMsg(null); }} placeholder='{"format":"zlink-channel",…}' placeholderTextColor={C.faint} style={[a.input, a.wide]} multiline autoCapitalize="none" autoCorrect={false} />
      {msg && <Text style={a.small}>{msg}</Text>}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Button small title="ADD CHANNEL" onPress={() => {
          const r = parseChannelExport(text);
          if (!r.ok) { setMsg(r.error); return; }
          onAdd(r.channels);
          const v = r.validated;
          setMsg(`Added ${r.channels.map((c) => c.name).join(', ')}${v?.rmse != null ? ` (checked in Studio against ${v.reference}: RMSE ${v.rmse}, ${v.n} frames)` : ''}. Verify it against a gauge before trusting alerts.`);
          setText('');
        }} />
      </View>
    </View>
  );
}

function Row({ name, value, unit, spark, sub, subWarn }: { name: string; value: string; unit: string; spark?: number[]; sub?: string; subWarn?: boolean }) {
  const a = useS();
  return (
    <View style={a.row}>
      <View style={{ flex: 1 }}>
        <Text style={[a.name, { flex: 0 }]} numberOfLines={1}>{name}</Text>
        {sub && <Text style={[a.rowSub, subWarn && { color: C.warn }]} numberOfLines={1}>{sub}</Text>}
      </View>
      {spark && <Sparkline data={spark.slice(-120)} width={60} height={22} color={C.accent2} />}
      <Text style={a.val}>{value} <Text style={a.unit}>{unit}</Text></Text>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 16, fontFamily: F.head, letterSpacing: 1.5, marginBottom: 6 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  small: { color: C.faint, fontSize: 12, marginTop: 8 },
  health: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12, marginBottom: 10 },
  healthK: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2 },
  healthT: { color: C.text, fontFamily: F.label, fontSize: 13, flex: 1 },
  rowSub: { color: C.faint, fontFamily: F.monoMed, fontSize: 10, marginTop: 1 },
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
  chRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 6 },
  hitBytes: { color: C.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
}));
