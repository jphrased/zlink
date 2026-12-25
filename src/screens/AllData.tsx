import { Diagnostics, DriveBlackBox, ReadinessTimeline } from './Diagnostics';
import { VerifySensors } from './VerifySensors';
import { decodeHex, HexCandidate, HexSuggestion } from '../ai/raceEngineer';
import { captureHex } from '../obd/hexCapture';
import { setSettings, useSettings } from '../telemetry/settings';
import { demoteTile, promoteTile } from '../telemetry/liveTiles';
import { fmtAge } from '../telemetry/tripFilter';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { HealthCard, TireCard } from './LiveWidgets';
import { Button, Chips, ScreenHeader, SectionTitle, Sparkline } from '../ui/components';
import { SensorCards } from './SensorCards';
import { C, F, themed } from '../ui/theme';
import { display, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { channelSource, customChannels, CustomChannel, evalFormula, saveCustomChannels } from '../telemetry/custom';
import { parseChannelExport } from '../../packages/telemetry-core/src/mode22';
import { saveHexCapture } from '../db/trips';
import { CanDiffFinder } from './CanDiffFinder';
import { LOG_SLOTS, SLOTS } from '../telemetry/derived';
import { useEngineSel } from './useEngine';
import { groupReadings, healthSummary, readingAge } from '../telemetry/dataGroups';

const MODULES = [
  { key: '7E0', label: 'Engine 7E0' }, { key: '7E1', label: 'Trans 7E1' }, { key: '7E2', label: '7E2' }, { key: '7E3', label: '7E3' }, { key: '740', label: 'Brakes / ABS 740' },
] as const;

/** Every parameter the car reported as supported, live, plus the Mode 22 scanner. */
type DataPage = 'overview' | 'sensors' | 'diagnostics';
export function AllData({ initialPage = 'overview' }: { initialPage?: DataPage } = {}) {
  const st = useEngineSel((e) => e, 200);
  const u = useUnits();
  const a = useS();
  const [channels, setChannels] = useState(customChannels());
  const live = st.status === 'live' && !st.reconnecting;
  const sample = live ? st.sample : null;
  const v = sample?.v ?? {};
  const W = Math.min(useWindowDimensions().width, 520);
  const set = useSettings();
  const remove = (key: string) => { const c = channels.filter((x) => x.key !== key); saveCustomChannels(c); setChannels(c); if (set.liveTiles.includes(key)) setSettings({ liveTiles: demoteTile(set.liveTiles, key) }); };
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [page, setPage] = useState<DataPage>(initialPage);
  const [diagVisited, setDiagVisited] = useState(initialPage === 'diagnostics');
  const [query, setQuery] = useState('');
  const [details, setDetails] = useState<string | null>(null);
  const matches = (...words: string[]) => words.some((w) => w.toLowerCase().includes(query.trim().toLowerCase()));
  const go = (next: typeof page) => {
    if (next === 'diagnostics') setDiagVisited(true);
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const health = healthSummary({ status: st.reconnecting ? 'reconnecting' : st.status, phoneOnly: engine.connectKind === 'phone', sim: engine.connectKind === 'sim', mil: st.mil, dtcs: st.dtcs, pending: st.dtcPending, permanent: st.dtcPermanent });
  const toggleTile = (key: string) => setSettings({ liveTiles: set.liveTiles.includes(key) ? demoteTile(set.liveTiles, key) : promoteTile(set.liveTiles, key) });
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
        <ScreenHeader title="DATA" sub={live ? engine.connectKind === 'phone' ? 'PHONE SENSORS ONLY' : `${engine.connectKind === 'sim' ? 'DEMO · SIMULATED · ' : ''}${st.supported.length} PIDS · ${st.hz.toFixed(0)} HZ` : st.reconnecting ? 'RECONNECTING · READINGS SHOW --' : 'OFFLINE · READINGS SHOW --'} />
        <Chips value={page} options={[{ key: 'overview', label: 'Overview' }, { key: 'sensors', label: 'All sensors' }, { key: 'diagnostics', label: 'Diagnostics' }]} onChange={go} />
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      {page === 'overview' && <>
      {/* health first: faults lead; no adapter, not read yet and "read, no fault" stay distinct */}
      <View style={a.health} accessibilityLabel="Vehicle health">
        <Text style={a.healthK}>HEALTH</Text>
        {health.map((h) => (
          <View key={h.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: h.level === 'fault' ? C.hot : h.level === 'ok' ? C.good : C.faint }} />
            <Text style={[a.healthT, h.level === 'fault' && { color: C.hot }]}>{h.text}</Text>
          </View>
        ))}
      </View>
      <SensorCards width={W - 32} />
      <TireCard width={W - 32} />
      {live && engine.connectKind !== 'phone' && <HealthCard width={W - 32} />}
      </>}
      {page === 'sensors' && <>
        <TextInput style={a.input} value={query} onChangeText={setQuery} placeholder="Search sensors or PID" placeholderTextColor={C.faint} accessibilityLabel="Search sensors" autoCorrect={false} />
        {!live && <Text style={a.p}>Connect to see live readings. Configured channels remain listed.</Text>}
        {matches('Lateral G', 'Longitudinal G', 'Calculated gear', 'GPS', 'Altitude') && <SectionTitle>PHONE SENSORS</SectionTitle>}
        {matches('Lateral G') && <Row name="Lateral G" value={sample?.gLat != null ? sample.gLat.toFixed(2) : '--'} unit="g" spark={live ? st.history.map((h) => h.gLat) : undefined} />}
        {matches('Longitudinal G') && <Row name="Longitudinal G" value={sample?.gLon != null ? sample.gLon.toFixed(2) : '--'} unit="g" spark={live ? st.history.map((h) => h.gLon) : undefined} />}
        {matches('Calculated gear') && <Row name="Calculated gear" value={engine.connectKind === 'phone' ? '-- (needs rpm)' : sample?.gear != null ? String(sample.gear) : sample && st.neutral ? 'N' : '--'} unit="" />}
        {matches('GPS') && <Row name="GPS" value={sample?.lat != null && sample.lon != null ? `${sample.lat.toFixed(5)}, ${sample.lon.toFixed(5)}` : 'no fix'} unit="" />}
        {matches('Altitude') && <Row name={engine.altIsSeaLevel || sample?.alt == null ? 'Altitude (sea level)' : 'Altitude (GPS height, not sea level)'} value={sample?.alt != null ? sample.alt.toFixed(0) : '--'} unit="m" />}
          {channels.some((c) => matches(c.name, c.key, c.did.toString(16))) && <SectionTitle>CUSTOM CHANNELS</SectionTitle>}
          {channels.filter((c) => matches(c.name, c.key, c.did.toString(16))).map((c) => {
            const lg = live ? engine.lastGood(c.key) : null;
            const stale = lg != null && lg.ageMs > 3000;
            const onTile = set.liveTiles.includes(c.key);
            return (
              <Pressable key={c.key} onLongPress={() => remove(c.key)}>
                <Row name={`${c.name}  ·  ${channelSource(c)}`} value={v[c.key] != null && !stale ? v[c.key].toFixed(1) : '--'} unit={c.unit}
                  spark={live ? st.history.map((h) => h.v[c.key] ?? NaN).filter((x) => !isNaN(x)) : undefined} />
                <View style={a.chRow}>
                  <Text style={[a.small, { marginTop: 0, flex: 1, color: stale ? C.accent : C.faint }]}>{stale ? `No reply · last good ${lg!.v.toFixed(1)} ${c.unit}, ${fmtAge(lg!.ageMs)}` : lg ? 'Live' : live ? 'Waiting for the first reply' : 'Offline'}{set.verifiedSensors.includes(c.key) ? ' · verified' : ''}</Text>
                  <Button small kind="ghost" title={onTile ? 'ON LIVE ✓' : 'PROMOTE TO LIVE TILE'} onPress={() => toggleTile(c.key)} />
                </View>
              </Pressable>
            );
          })}
          {channels.length > 0 && <Text style={a.small}>Long-press a custom channel to remove it.</Text>}

          {/* every standard PID the car answered, grouped; each row names its source PID and the reading's age */}
          {groupReadings(st.supported.filter((p) => matches(p.name, p.key, p.pid.toString(16), p.pid.toString(16).padStart(2, '0')))).map((g) => (
            <React.Fragment key={g.group}>
              <SectionTitle>{g.group.toUpperCase()} · STANDARD OBD-II</SectionTitle>
              {g.items.map((p) => {
                const val = v[p.key];
                const age = readingAge(live ? engine.lastGood(p.key)?.ageMs : null);
                const dsp = val != null && !age.stale ? display(val, p.unit, u) : { v: '--', unit: '' };
                const name = p.key === 'iat' && set.verifiedSensors.includes('cact') ? `${p.name} (not charge air)` : p.name;
                const expanded = details === p.key;
                return <Pressable key={p.key} onPress={() => setDetails(expanded ? null : p.key)} accessibilityRole="button" accessibilityState={{ expanded }}>
                  <Row name={name} value={dsp.v} unit={dsp.unit} sub={age.stale ? age.text : val == null ? 'No current reading' : undefined} subWarn={age.stale} spark={live ? st.history.map((h) => h.v[p.key] ?? NaN).filter((x) => !isNaN(x)) : undefined} />
                  {expanded && <Text style={[a.small, { marginBottom: 8 }]}>PID {p.pid.toString(16).toUpperCase().padStart(2, '0')} · {engine.connectKind === 'sim' ? 'simulated' : 'OBD-II'} · {age.text}{set.verifiedSensors.includes(p.key) ? ' · verified' : ''}</Text>}
                </Pressable>;
              })}
            </React.Fragment>
          ))}

      </>}
      {diagVisited && (
        // Keep a running scanner and draft notes mounted when changing Data tabs.
        <View style={page === 'diagnostics' ? undefined : { display: 'none' }} importantForAccessibility={page === 'diagnostics' ? 'auto' : 'no-hide-descendants'}>
          <SectionTitle>TROUBLE CODES</SectionTitle>
          <Diagnostics />
          {live && engine.connectKind !== 'phone' && <>
            <SectionTitle>VERIFY SENSORS</SectionTitle>
            <VerifySensors />
            <Scanner onAdd={(c) => { const next = [...channels.filter((x) => x.key !== c.key), c]; saveCustomChannels(next); setChannels(next); }} clutch={channels.find((c) => c.key === 'clutchSw')} onRemove={() => remove('clutchSw')} />
          </>}
          <SectionTitle>FROM ZLINK STUDIO</SectionTitle>
          <StudioImport onAdd={(cs) => { const keys = new Set(cs.map((c) => c.key)); const next = [...channels.filter((x) => !keys.has(x.key)), ...cs]; saveCustomChannels(next); setChannels(next); }} />
          <SectionTitle>DRIVE BLACK BOX</SectionTitle>
          <DriveBlackBox />
          <SectionTitle>EMISSIONS READINESS</SectionTitle>
          <ReadinessTimeline />
        </View>
      )}
      </ScrollView>
    </View>
  );
}

type Hit = { did: number; bytes: number[] };

/**
 * Mode 22 scanner: asks a module for each DID in a range and lists the ones that
 * answer. Use it parked, engine running, to hunt for oil pressure, knock, wastegate
 * duty, transmission temp, etc.: rev the engine or let it warm and watch which values move.
 */
function Scanner({ onAdd, clutch, onRemove }: { onAdd: (c: CustomChannel) => void; clutch: CustomChannel | undefined; onRemove: () => void }) {
  const a = useS();
  const [mode, setMode] = useState<'mode22' | 'can'>('mode22');
  const [mod, setMod] = useState<string>('7E0');
  const [start, setStart] = useState('1100');
  const [end, setEnd] = useState('11FF');
  const [hits, setHits] = useState<Hit[]>([]);
  const [progress, setProgress] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const [adding, setAdding] = useState<Hit | null>(null);
  const [name, setName] = useState('');
  const [formula, setFormula] = useState('A');
  const [unit, setUnit] = useState('');
  const [slot, setSlot] = useState('custom');
  const [more, setMore] = useState(false);

  const run = async () => {
    const s = parseInt(start, 16), e = parseInt(end, 16);
    if (!(s >= 0 && e >= s && e <= 0xffff && e - s <= 4096)) { setProgress('Enter a hex range of up to 4096 DIDs, e.g. 1100 to 11FF.'); return; }
    if (mod === '740' && (engine.connectKind !== 'sim' && (engine.state.sample?.speed ?? 0) > 0)) { setProgress('Park first: the brake computer is only scanned with the car standing still.'); return; }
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
      <SectionTitle>ENHANCED PID SCANNER</SectionTitle>
      <Chips value={mode} options={[{ key: 'mode22', label: 'Mode 22 scan' }, { key: 'can', label: 'CAN Diff Finder (clutch)' }]} onChange={(m) => !busy && setMode(m)} />
      {mode === 'can' ? <CanDiffFinder bound={clutch} onBind={onAdd} onRemove={onRemove} /> : <>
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
          {/* reading another computer means switching the adapter over and back: too slow to run next to rpm while driving */}
          {mod !== '740' && <Button small kind="ghost" title="ADD" onPress={() => { setAdding(h); setName(''); setFormula('A'); setUnit(''); setSlot('custom'); }} />}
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
            <Text style={[a.small, { color: C.accent, paddingVertical: 10 }]} accessibilityRole="button" onPress={() => setMore((m) => !m)}>{more ? 'Hide' : 'Show'} {LOG_SLOTS.length} more for the Engine Health log</Text>
            {more && <Chips value={slot} options={LOG_SLOTS.map((x) => ({ key: x.key, label: x.name }))} onChange={(k) => { setSlot(k); const sl = LOG_SLOTS.find((x) => x.key === k); if (sl) { setName(sl.name); setUnit(sl.unit); } }} />}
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
      </>}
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
