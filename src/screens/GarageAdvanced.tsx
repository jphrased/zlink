import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Chips, SectionTitle } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { setSettings, useSettings } from '../telemetry/settings';
import { getApiKey, setApiKey } from '../ai/claude';
import { getGeminiKey, looksLikeGeminiKey, setGeminiKey } from '../ai/gemini';
import { getOpenAiKey, looksLikeOpenAiKey, setOpenAiKey } from '../ai/openai';
import { addMod, deleteMod, listMods, listTrips, loadHabits, ModEntry } from '../db/trips';
import { BaselineProfile, buildProfile } from '../telemetry/baseline';
import { SetupAB } from './SetupAB';
import { MapsSection, WatchHapticsCard } from './GarageWatch';
import { beyondStockFuel, FUEL_CHOICES, fuelLabel } from '../telemetry/service';
import { exportBackup, restoreBackup } from '../db/backup';
import { connectDrive, disconnectDrive, setDriveOption, syncNow, syncStatus, SyncBadge } from '../sync/driveSync';
import { engine } from '../telemetry/engine';
import { TOPOLOGY_LABEL } from '../telemetry/topology';
import { bondedDevices, canAutoOpen, carDevice, openAutoOpenSettings, setCarDevice, startSoundMeter, stopSoundMeter } from '../telemetry/phoneNative';
import { getWatchShiftMode, initWatch, onWatchMessage, onWatchShiftMode, setWatchShiftMode, testWatch, WATCH_MODES, WatchShiftMode, watchStatus, WatchStatus, watchAvailable, watchLastHeard } from '../wear/watchBridge';

/** Garage → Advanced: PID verification flags, vehicle setup, cues, watch. */
export function AdvancedSection() {
  const set = useSettings();
  const g = useS();
  const [watchOk, setWatchOk] = useState(watchAvailable());
  const [watchMsg, setWatchMsg] = useState<string | null>(null);
  const [heard, setHeard] = useState<number | null>(watchLastHeard());
  const [ws, setWs] = useState<WatchStatus | null>(null);
  const [wMode, setWMode] = useState<WatchShiftMode>(getWatchShiftMode());
  useEffect(() => onWatchShiftMode(setWMode), []);
  const [now, setNow] = useState(Date.now());
  // Live link status while the watch switch is on: re-check the Bluetooth link every 5 s and
  // listen for the watch app (it sends heart rate every second while it's open).
  useEffect(() => {
    if (!set.watch) return;
    let alive = true;
    const check = () => { initWatch().then((ok) => alive && setWatchOk(ok)); watchStatus().then((st) => alive && setWs(st)); setNow(Date.now()); };
    check();
    const iv = setInterval(check, 5000);
    const off = onWatchMessage((t) => alive && setHeard(t));
    return () => { alive = false; clearInterval(iv); off(); };
  }, [set.watch]);
  const appOpen = heard != null && now - heard < 15000;
  const [habitTrips, setHabitTrips] = useState<number | null>(null);
  useEffect(() => { loadHabits().then((h) => setHabitTrips(h.trips)).catch(() => undefined); }, []);
  const imp = set.units === 'imperial';
  const kg = (k: number) => (imp ? `${Math.round(k * 2.20462)} lb` : `${k} kg`);
  return (
    <>
      <SectionTitle>ADVANCED · VERIFY ON YOUR CAR</SectionTitle>
      <View style={g.card}>
        <Text style={g.label}>PID 0D speed comes from</Text>
        <Chips value={set.speedSource} options={[{ key: 'rear', label: 'Driven rear wheels' }, { key: 'abs4', label: '4-wheel ABS average' }]} onChange={(x) => setSettings({ speedSource: x })} />
        <Text style={g.hint}>Used for wheel slip (PID 0D vs GPS) until the Mode 22 wheel-speed codes are found. Test: a gentle launch on gravel. If slip reads about half of what you feel, pick ABS average.</Text>
        <Text style={[g.label, { marginTop: 14 }]}>PID 0F intake temp sensor sits</Text>
        <Chips value={set.iatLocation} options={[{ key: 'postIc', label: 'After intercooler (CAT)' }, { key: 'preTurbo', label: 'Before turbos (ambient)' }]} onChange={(x) => setSettings({ iatLocation: x })} />
        <Text style={g.hint}>Test: after a hard pull, a post-intercooler sensor jumps 10°+ above ambient; a pre-turbo one barely moves. Intercooler efficiency and the heat-soak counter use this.</Text>
        <Row label="OPC solenoid delete / block-off fitted (hides P06DA, skips the Pressure Response Watchdog step check)">
          <Switch value={set.opcDelete} onValueChange={(x) => setSettings({ opcDelete: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Row label="Upgraded heat exchanger">
          <Switch value={set.upgradedHx} onValueChange={(x) => setSettings({ upgradedHx: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Row label={`Curb weight · ${kg(set.curbKg)}`}>
          <Step onMinus={() => setSettings({ curbKg: set.curbKg - 5 })} onPlus={() => setSettings({ curbKg: set.curbKg + 5 })} />
        </Row>
        <Row label={`Driver + cargo · ${kg(set.driverKg)}`}>
          <Step onMinus={() => setSettings({ driverKg: Math.max(40, set.driverKg - 5) })} onPlus={() => setSettings({ driverKg: set.driverKg + 5 })} />
        </Row>
        <Text style={g.hint}>Weights feed the virtual dyno. 1% of weight is about 1% of horsepower.</Text>
      </View>

      <SectionTitle>SHIFT COACH</SectionTitle>
      <View style={g.card}>
        <Text style={g.row}>Daily: {habitTrips == null ? '…' : habitTrips >= 5 ? 'learned your shift habits' : `learning your shift habits (${habitTrips}/5 trips)`}</Text>
        <Text style={g.hint}>Daily taps once at your own usual upshift for that throttle and hill. Backroad double-pulses at the torque handoff, never mid-corner. Circuit and Drag triple-burst just before your shift point, early by your reaction time.</Text>
        <Text style={[g.label, { marginTop: 12 }]}>Circuit / Drag shift point</Text>
        <Chips value={set.shiftTarget} options={[{ key: 'dash', label: 'Match my dash' }, { key: 'perGear', label: 'Custom by gear' }, { key: 'limiter', label: 'Torque crossover' }]} onChange={(x) => setSettings({ shiftTarget: x })} />
        {set.shiftTarget === 'dash' && (
          <>
            <Row label={`Cluster shift indicator set to · ${set.dashShiftRpm.toLocaleString()} rpm`}>
              <Step onMinus={() => setSettings({ dashShiftRpm: Math.max(3000, set.dashShiftRpm - 100) })} onPlus={() => setSettings({ dashShiftRpm: Math.min(6800, set.dashShiftRpm + 100) })} />
            </Row>
            <Text style={g.hint}>Enter the rpm you set for the shift indicator in the Z's digital cluster. The phone shift lights, the Circuit/Drag cue and the watch's Spirited and Track buzzes then line up with your dash (cues still fire slightly early by your reaction lead).</Text>
          </>
        )}
        {set.shiftTarget === 'perGear' && (
          <>
            {set.perGearShiftRpm.slice(0, 5).map((r, i) => (
              <Row key={i} label={`${i + 1} → ${i + 2} · ${r.toLocaleString()} rpm`}>
                <Step onMinus={() => setSettings({ perGearShiftRpm: set.perGearShiftRpm.map((x, j) => (j === i ? Math.max(3000, x - 100) : x)) })} onPlus={() => setSettings({ perGearShiftRpm: set.perGearShiftRpm.map((x, j) => (j === i ? Math.min(6800, x + 100) : x)) })} />
              </Row>
            ))}
          </>
        )}
        {set.shiftTarget === 'limiter' && <Text style={g.hint}>Shifts where the next gear gives more wheel torque. With the VR30's flat torque this is near the limiter.</Text>}
        <Row label={`Reaction lead (Circuit / Drag) · ${set.shiftLeadMs} ms`}>
          <Step onMinus={() => setSettings({ shiftLeadMs: Math.max(0, set.shiftLeadMs - 25) })} onPlus={() => setSettings({ shiftLeadMs: Math.min(600, set.shiftLeadMs + 25) })} />
        </Row>
      </View>

      <SectionTitle>WEATHER</SectionTitle>
      <View style={g.card}>
        <Row label="Fetch weather at trip start (Open-Meteo)">
          <Switch value={set.weather} onValueChange={(x) => setSettings({ weather: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Text style={g.hint}>Sends the trip's start location, rounded to about 1 km, to open-meteo.com once per trip. Nothing else leaves the phone. Used for humidity-corrected density altitude, dyno correction, heat-soak context and wet/cold grip notes.</Text>
      </View>

      <CarSection />

      <SectionTitle>CUES & WATCH</SectionTitle>
      <View style={g.card}>
        <Row label="Phone vibration for shift, rev-match and critical alerts">
          <Switch value={set.haptics} onValueChange={(x) => setSettings({ haptics: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Row label="Spoken cues and end-of-drive recap (car Bluetooth audio)">
          <Switch value={set.voiceCues} onValueChange={(x) => setSettings({ voiceCues: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Text style={[g.hint, { color: C.text, marginTop: 0 }]}>Connection: {TOPOLOGY_LABEL[engine.topology(now)]}</Text>
        <Chips value={set.linkMode} options={[{ key: 'auto', label: 'AUTO' }, { key: 'manual', label: 'MANUAL' }]} onChange={(x) => setSettings({ linkMode: x })} />
        <Text style={g.hint}>{set.linkMode === 'auto' ? 'Auto: the watch link turns on when the watch app opens, and watch-only trips import by themselves.' : 'Manual: nothing connects or starts until you do it here or on the Live screen.'}</Text>
        <Row label={`Galaxy Watch companion${set.watch ? (watchOk ? ' · watch linked' : ' · no watch linked') : ''}`}>
          <Switch value={set.watch} onValueChange={async (x) => { setSettings({ watch: x }); if (x) setWatchOk(await initWatch()); }} trackColor={{ true: C.accent }} />
        </Row>
        {set.watch && (
          <Text style={[g.hint, { color: watchOk ? C.good : C.hot }]}>
            {watchOk ? '✓ Watch linked over Bluetooth' : '✕ No watch linked to this phone (check the Galaxy Wearable app)'}
            {'\n'}
            {ws ? (ws.withApp.length ? `✓ ZLink watch app found on ${ws.withApp.join(', ')}` : ws.linked.length ? '✕ Watch linked, but the phone can\'t see the ZLink watch app on it' : '') : ''}
            {ws?.error ? ` (${ws.error})` : ''}
            {'\n'}
            {appOpen ? '✓ ZLink watch app is open and talking' : heard ? `ZLink watch app last heard ${Math.round((now - heard) / 1000)} s ago` : '… Open ZLink on the watch to confirm the app link'}
          </Text>
        )}
        {set.watch && (
          <>
            <Text style={[g.hint, { color: C.text, marginTop: 10 }]}>Watch shift cues (also selectable on the watch)</Text>
            <Chips value={wMode} options={WATCH_MODES.map((m) => ({ key: m.id, label: m.label }))} onChange={(m) => setWatchShiftMode(m)} />
            <Text style={g.hint}>{WATCH_MODES.find((m) => m.id === wMode)?.detail}</Text>
          </>
        )}
        {set.watch && (
          <Button small kind="ghost" title="TEST WATCH BUZZ" onPress={async () => { const r = await testWatch(wMode); setWatchOk(r.ok); setWatchMsg(r.msg); }} style={{ marginTop: 6 }} />
        )}
        {set.watch && watchMsg && <Text style={[g.hint, { color: watchOk ? C.text : C.hot }]}>{watchMsg}</Text>}
        <Text style={g.hint}>Needs the ZLink watch app (ZLink-Wear.apk) installed on the watch. Opening ZLink on the watch turns this on by itself. The test plays the selected mode's shift buzz on your wrist.</Text>
      </View>
      <WatchHapticsCard />
      <MapsSection />
    </>
  );
}

/** Garage → Car: zero-touch trips from the head unit's Bluetooth, callouts, cabin sound. */
function CarSection() {
  const set = useSettings();
  const g = useS();
  const [car, setCar] = useState(carDevice());
  const [list, setList] = useState<{ name: string; address: string }[] | null>(null);
  const [autoOpen, setAutoOpen] = useState(canAutoOpen());
  return (
    <>
      <SectionTitle>CAR BLUETOOTH & PHONE-ONLY</SectionTitle>
      <View style={g.card}>
        <Row label="Start a phone-only session when the car's Bluetooth connects">
          <Switch value={set.carAutoStart} onValueChange={(x) => setSettings({ carAutoStart: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Text style={g.hint}>Car: {car.name ?? (car.address ? car.address : 'any device named NISSAN or MY-CAR')}. Records GPS, G-force, shifts, 0-60 and grade with no adapter, and upgrades to OBD-II when your last adapter answers. Saved 90 s after the car disconnects.</Text>
        <Button small kind="ghost" title={list ? 'HIDE DEVICES' : 'PICK YOUR CAR'} onPress={() => setList(list ? null : bondedDevices())} style={{ marginTop: 6 }} />
        {list?.map((d) => (
          <Button key={d.address} small kind={car.address === d.address ? 'primary' : 'ghost'} title={d.name} onPress={() => { setCarDevice(d.name, d.address); setCar({ name: d.name, address: d.address }); setList(null); }} style={{ marginTop: 4 }} />
        ))}
        {list && list.length === 0 && <Text style={g.hint}>No paired devices visible (allow Nearby devices for ZLink).</Text>}
        <Button small kind="ghost" title={autoOpen ? 'ZLINK CAN OPEN ITSELF ✓' : 'LET ZLINK OPEN ITSELF'} onPress={() => { openAutoOpenSettings(); setTimeout(() => setAutoOpen(canAutoOpen()), 4000); }} style={{ marginTop: 6 }} />
        <Text style={g.hint}>{autoOpen ? 'ZLink opens when the car connects.' : 'Android blocks apps from opening in the background. Without "Display over other apps" you get a notification to tap instead.'}</Text>

        <Text style={[g.hint, { color: C.text, marginTop: 10 }]}>Voice callouts (oil ready, 0-60, bookmark)</Text>
        <Chips value={set.voiceCallouts} options={[{ key: 'off', label: 'Off' }, { key: 'noWatch', label: 'When no watch' }, { key: 'always', label: 'Always' }]} onChange={(x) => setSettings({ voiceCallouts: x })} />
        <Row label="Cabin sound level (mic level only, nothing recorded)">
          <Switch value={set.cabinDb} onValueChange={async (x) => { if (x) { const ok = await startSoundMeter(); setSettings({ cabinDb: ok }); stopSoundMeter(); } else setSettings({ cabinDb: false }); }} trackColor={{ true: C.accent }} />
        </Row>
        <Text style={g.hint}>Approximate, unweighted dB for spotting exhaust and spool peaks next to your G and boost. Each 50 ms of audio is reduced to one number in memory and discarded.</Text>
      </View>
    </>
  );
}

/** Garage → AI Race Engineer: engine, cloud provider (free Gemini key, or paid OpenAI / Claude keys), keys in Android's encrypted storage. */
export function AiSection() {
  const set = useSettings();
  const g = useS();
  const prov = set.aiProvider ?? 'gemini';
  const [hasKey, setHasKey] = useState({ gemini: false, openai: false, claude: false });
  const [draft, setDraft] = useState('');
  useEffect(() => {
    Promise.all([getGeminiKey(), getOpenAiKey(), getApiKey()]).then(([gk, ok, ck]) => setHasKey({ gemini: !!gk, openai: !!ok, claude: !!ck }));
  }, []);
  useEffect(() => setDraft(''), [prov]);
  const save = async () => {
    const k = draft.trim();
    if (!k) return;
    const store = async () => {
      if (prov === 'gemini') await setGeminiKey(k); else if (prov === 'openai') await setOpenAiKey(k); else await setApiKey(k);
      setDraft(''); setHasKey((h) => ({ ...h, [prov]: true }));
    };
    if ((prov === 'gemini' && !looksLikeGeminiKey(k)) || (prov === 'openai' && !looksLikeOpenAiKey(k))) {
      Alert.alert(prov === 'gemini' ? 'That does not look like an AI Studio key' : 'That does not look like an OpenAI key', prov === 'gemini' ? 'Gemini keys from aistudio.google.com start with "AIza". Save it anyway?' : 'OpenAI keys start with "sk-". Save it anyway?', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Save', onPress: store },
      ]);
    } else await store();
  };
  const remove = async () => {
    if (prov === 'gemini') await setGeminiKey(null); else if (prov === 'openai') await setOpenAiKey(null); else await setApiKey(null);
    setHasKey((h) => ({ ...h, [prov]: false }));
  };
  return (
    <>
      <SectionTitle>AI RACE ENGINEER</SectionTitle>
      <View style={g.card}>
        <Chips value={set.ai} options={[{ key: 'cloud', label: 'Cloud AI (your key)' }, { key: 'rules', label: 'On-device only' }, { key: 'off', label: 'Off' }]} onChange={(x) => setSettings({ ai: x })} />
        {set.ai === 'cloud' && (
          <>
            <Text style={[g.label, { marginTop: 12 }]}>PROVIDER</Text>
            <Chips value={prov} options={[{ key: 'gemini', label: 'Google Gemini (Free AI Studio Key)' }, { key: 'openai', label: 'OpenAI (paid key)' }, { key: 'claude', label: 'Anthropic Claude' }]} onChange={(x) => setSettings({ aiProvider: x })} />
            <Text style={[g.label, { marginTop: 12 }]}>{prov === 'gemini' ? 'Gemini API key' : prov === 'openai' ? 'OpenAI API key' : 'Anthropic API key'} {hasKey[prov] ? '· saved' : '· not set'}</Text>
            {!hasKey[prov] ? (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TextInput value={draft} onChangeText={setDraft} placeholder={prov === 'gemini' ? 'AIza…' : prov === 'openai' ? 'sk-…' : 'sk-ant-…'} placeholderTextColor={C.faint} secureTextEntry autoCapitalize="none" autoCorrect={false} style={g.input} />
                <Button small title="SAVE" onPress={save} />
              </View>
            ) : (
              <Button small kind="ghost" title="REMOVE KEY" onPress={remove} style={{ marginTop: 6 }} />
            )}
            <Text style={g.hint}>{prov === 'gemini'
              ? 'Free: sign in at aistudio.google.com, tap "Get API key", create a key and paste it here. The free tier has daily limits (plenty for post-drive debriefs) and costs $0 without billing turned on. Google may use free-tier requests to improve its products, which is why ZLink only ever sends trip statistics.'
              : prov === 'openai' ? 'Create a key at platform.openai.com → API keys. OpenAI API use is billed to that account (a ChatGPT Plus subscription does not include API credit); a debrief costs well under a cent with gpt-5-mini. For ChatGPT itself, use Send to AI App on a trip.'
              : 'Create a key at console.anthropic.com. Usage is billed to your Anthropic account: a debrief costs about 1–2 cents. A Claude.ai subscription cannot be used here; for that, use Send to AI App on a trip.'}
              {' '}ZLink never sends your GPS route. Without a key or signal, the on-device debrief is used.</Text>
          </>
        )}
      </View>
    </>
  );
}

/** Mod & setup change log + fuel fill-ups (feeds trend charts and the octane-sensitivity check). */
export function ModsSection() {
  const g = useS();
  const set = useSettings();
  const [mods, setMods] = useState<ModEntry[]>([]);
  const [title, setTitle] = useState('');
  const [ab, setAb] = useState(false);
  const refresh = () => listMods().then(setMods).catch(() => undefined);
  useEffect(() => { refresh(); }, []);
  return (
    <>
      <SectionTitle>MODS, SETUP & FUEL LOG</SectionTitle>
      <View style={g.card}>
        <Text style={g.label}>Filled up with</Text>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          {FUEL_CHOICES.map((f) => (
            <Button key={f.label} small kind={fuelLabel(set.lastFuel) === fuelLabel(f.fuel) ? 'primary' : 'ghost'} title={f.label} onPress={async () => {
              await addMod({ at: Date.now(), kind: 'fuel', title: `Fill-up ${fuelLabel(f.fuel)}`, octane: f.label, aki: f.fuel.aki, ethanol_pct: f.fuel.ethanolPct });
              setSettings({ lastFuel: f.fuel }); refresh();
            }} />
          ))}
        </View>
        <Text style={g.hint}>Octane (AKI) and ethanol % are saved separately. 93 AKI pump gas is the default. E30 and E85 are above the ethanol Nissan specifies for a stock Z: only with a tune made for it.</Text>
        {beyondStockFuel(set.lastFuel) && <Text style={[g.hint, { color: C.warn }]}>Last fill-up {fuelLabel(set.lastFuel)}: beyond Nissan's stock fuel guidance.</Text>}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <TextInput value={title} onChangeText={setTitle} placeholder="Mod or setup change (e.g. Heat exchanger)" placeholderTextColor={C.faint} style={g.input} />
          <Button small title="ADD" onPress={async () => { if (title.trim()) { await addMod({ at: Date.now(), kind: 'mod', title: title.trim() }); setTitle(''); refresh(); } }} />
        </View>
        <Button small kind="ghost" title="SETUP A/B TEST (BEFORE vs AFTER A MOD)" onPress={() => setAb(true)} style={{ marginTop: 10 }} />
        <SetupAB visible={ab} onClose={() => setAb(false)} />
        {mods.slice(0, 8).map((m) => (
          <View key={m.id} style={g.mod}>
            <Text style={g.modDate}>{new Date(m.at).toLocaleDateString()}</Text>
            <Text style={g.modTitle} numberOfLines={1}>{m.title}</Text>
            <Text style={g.del} onPress={async () => { await deleteMod(m.id); refresh(); }}>✕</Text>
          </View>
        ))}
      </View>
    </>
  );
}

function Step({ onMinus, onPlus }: { onMinus: () => void; onPlus: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Button small kind="ghost" title="−" onPress={onMinus} />
      <Button small kind="ghost" title="+" onPress={onPlus} />
    </View>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const g = useS();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 10 }}>
      <Text style={[g.row, { flex: 1 }]}>{label}</Text>
      {children}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, borderTopColor: 'rgba(255,255,255,0.14)', padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5, marginBottom: 6 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  row: { color: C.text, fontSize: 14 },
  input: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  mod: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line, marginTop: 6 },
  modDate: { color: C.dim, fontFamily: F.mono, fontSize: 12, width: 82 },
  modTitle: { color: C.text, fontSize: 14, flex: 1 },
  del: { color: C.faint, fontSize: 14, paddingHorizontal: 6 },
}));

/** My Z Baseline: this car's normal under the current setup (≥ 5 real-car trips since the last mod). */
export function BaselineSection() {
  const g = useS();
  const [p, setP] = useState<BaselineProfile | null>(null);
  useEffect(() => { Promise.all([listTrips(false), listMods()]).then(([t, m]) => setP(buildProfile(t, m))).catch(() => undefined); }, []);
  const f = (v: number, unit: string) => (unit === 'V' ? v.toFixed(2) : unit === '°C/s' ? v.toFixed(2) : Math.round(v).toLocaleString());
  return (
    <>
      <SectionTitle>MY Z BASELINE</SectionTitle>
      <View style={g.card}>
        <Text style={g.hint}>{p?.sinceTitle ? `Profile since "${p.sinceTitle}" (${new Date(p.since!).toLocaleDateString()}). Logging a new mod starts a fresh profile.` : 'Profile since your first real drive. Logging a mod starts a fresh profile.'}</Text>
        {p && !p.ready && <Text style={[g.hint, { color: C.accent }]}>Learning: {p.trips.length} of 5 real-car trips with an adapter. Demo and phone-only drives don't count.</Text>}
        {p?.metrics.map((m) => (
          <View key={m.key} style={g.mod}>
            <View style={{ flex: 1 }}>
              <Text style={g.modTitle}>{m.label}</Text>
              <Text style={g.modDate}>n={m.n}{m.latest != null ? ` · last trip ${f(m.latest, m.unit)} ${m.unit}` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[g.modTitle, { fontFamily: F.mono }, m.outside && { color: C.hot }]}>{f(m.median, m.unit)} {m.unit}</Text>
              <Text style={g.modDate}>{p.ready ? `normal ${f(m.lo, m.unit)}–${f(m.hi, m.unit)}` : 'learning'}</Text>
            </View>
          </View>
        ))}
        {p && p.trips.length > 0 && <Text style={g.hint}>Trips used: {p.trips.slice(-8).map((t) => new Date(t.at).toLocaleDateString()).join(', ')}{p.trips.length > 8 ? ` and ${p.trips.length - 8} earlier` : ''}</Text>}
        {p?.metrics.some((m) => m.outside) && <Text style={[g.hint, { color: C.hot }]}>Red: your last trip was outside this car's normal range. Worth a look if it repeats.</Text>}
      </View>
    </>
  );
}

/** Garage → Data management: full backup to one .zlink file, and restore (e.g. on a new phone). */
export function DataSection() {
  const g = useS();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const doExport = async () => {
    setBusy(true); setMsg('Building backup…');
    try { const r = await exportBackup(); setMsg(`Backup ready: ${r.trips} trips, ${(r.bytes / 1e6).toFixed(1)} MB. Save it to Drive, Files or send it to your new phone.`); }
    catch (e: any) { setMsg(`Backup failed: ${e?.message ?? e}`); }
    setBusy(false);
  };
  const doRestore = () => Alert.alert('Restore a backup?', 'This replaces every trip, log and setting on this phone with the ones in the backup. Export a backup first if you want to keep what is here.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Restore', style: 'destructive', onPress: async () => {
      setBusy(true); setMsg('Restoring…');
      try { const r = await restoreBackup(); setMsg(r ? `Restored ${r.trips} trips from ${new Date(r.createdAt).toLocaleString()}. Close and reopen ZLink to finish.` : null); }
      catch (e: any) { setMsg(e?.message ?? String(e)); }
      setBusy(false);
    } },
  ]);
  return (
    <>
      <SectionTitle>{'CLOUD & BACKUP'}</SectionTitle>
      <DriveSyncCard />
      <View style={g.card}>
        <Text style={g.hint}>One .zlink file with every trip (raw frames included), bookmarks, watch data, dyno runs, mods and fuel log, code history, Garage settings and your saved Mode 22 channels. Your Claude API key is not included; paste it again after restoring.</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Button small title="EXPORT FULL BACKUP" onPress={busy ? () => undefined : doExport} />
          <Button small kind="ghost" title="RESTORE BACKUP" onPress={busy ? () => undefined : doRestore} />
        </View>
        {msg && <Text style={[g.hint, { color: C.accent }]}>{msg}</Text>}
      </View>
    </>
  );
}

/**
 * Garage → Cloud & Backup → Google Drive: one-way trip inbox for ZLink Studio on the PC.
 * Wi-Fi only by default (clearly labeled), cellular toggle, Sync Now, status badge, privacy opt-ins.
 */
function DriveSyncCard() {
  const g = useS();
  const set = useSettings();
  const d = set.drive;
  const [badge, setBadge] = useState<SyncBadge | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = () => { syncStatus().then(setBadge).catch(() => undefined); };
  useEffect(() => { refresh(); const t = setInterval(refresh, 4000); return () => clearInterval(t); }, []);
  const tone = badge?.tone ?? 'off';
  const color = tone === 'ok' ? C.good : tone === 'pending' ? C.accent2 : tone === 'error' || tone === 'consent' ? C.hot : C.faint;
  const connect = async () => {
    setMsg('Opening Google…');
    const r = await connectDrive();
    setMsg(r.ok ? 'Connected. Trips upload to My Drive / ZLink / trips.' : r.error ?? 'Not connected.');
    refresh();
  };
  const now = async () => { setMsg('Queuing…'); const r = await syncNow(); setMsg(`${r.queued} file${r.queued === 1 ? '' : 's'} queued, ${r.unchanged} already up to date.`); refresh(); };
  const opt = (k: keyof typeof d) => (v: boolean) => setDriveOption({ [k]: v });
  return (
    <View style={g.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={g.label}>GOOGLE DRIVE → ZLINK STUDIO</Text>
        <View style={{ borderWidth: 1, borderColor: color, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
          <Text style={{ color, fontFamily: F.mono, fontSize: 11 }}>{badge?.label ?? '…'}</Text>
        </View>
      </View>
      <Text style={g.hint}>{badge?.detail ?? ''}</Text>
      <Text style={g.hint}>Each finished trip goes to My Drive / ZLink / trips as a .zlink-trip file, plus your baseline and service log. ZLink only sees files it created (Drive "drive.file" access). The phone stays the master copy: edits go up as a new revision of the same file.</Text>
      {!d.enabled || tone === 'consent' ? (
        <Button small title={tone === 'consent' ? 'RECONNECT GOOGLE DRIVE' : 'CONNECT GOOGLE DRIVE'} onPress={connect} style={{ marginTop: 10 }} />
      ) : (
        <>
          <Row label="Upload each trip when it ends"><Switch value={d.auto} onValueChange={opt('auto')} /></Row>
          <Row label={d.unmeteredOnly ? 'Wi-Fi only (no mobile data used)' : 'Wi-Fi or mobile data'}><Switch value={!d.unmeteredOnly} onValueChange={(v) => setDriveOption({ unmeteredOnly: !v })} /></Row>
          <Text style={g.hint}>Include in uploads (off = left on the phone):</Text>
          <Row label="Precise GPS route (map + heat map in Studio)"><Switch value={d.gps} onValueChange={opt('gps')} /></Row>
          <Row label="Heart rate from the watch"><Switch value={d.heartRate} onValueChange={opt('heartRate')} /></Row>
          <Row label="Raw Mode 22 captures (Studio's Mode 22 Lab)"><Switch value={d.mode22Raw} onValueChange={opt('mode22Raw')} /></Row>
          <Row label="CSV copy next to each trip"><Switch value={d.csv} onValueChange={opt('csv')} /></Row>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button small title="SYNC NOW" onPress={now} />
            <Button small kind="ghost" title="DISCONNECT" onPress={() => Alert.alert('Disconnect Google Drive?', 'Uploads stop. Files already in Drive stay there.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Disconnect', style: 'destructive', onPress: () => { disconnectDrive().then(refresh); } }])} />
          </View>
        </>
      )}
      {msg && <Text style={[g.hint, { color: C.accent }]}>{msg}</Text>}
    </View>
  );
}
