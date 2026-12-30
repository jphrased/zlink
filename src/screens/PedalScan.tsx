/**
 * Guided pedal scan (Data → Enhanced PID Scanner → Brake pedal / Clutch pedal / Parking brake): reads every code with the pedal up, then
 * one tap per pedal position. Shows what followed the pedal, and moves on to the next computer when nothing did. A clutch
 * switch or the parking brake can be bound to its slot. Read-only. Asking: src/obd/pedalScan.ts. Rules: telemetry-core/mode22Diff.ts.
 */
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { bytesHex, didHex, diffPasses, inTarget, M22Match, matchFormula, matchPlace, moduleName, ModuleResult, movedWhenPressed, PASS_NAMES, PedalKind, refusedText, reportText, ScanHit, ScanTarget, verdict } from '../../packages/telemetry-core/src/mode22Diff';
import { NISSAN } from '../obd/elm327';
import { capturePass, Pass, rounds, scanModule } from '../obd/pedalScan';
import { type CustomChannel, saveScanReport } from '../telemetry/custom';
import { engine } from '../telemetry/engine';
import { settings } from '../telemetry/settings';
import type { PedalPos } from '../telemetry/simModel';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { appVersionLabel } from '../update/updater';
import { useEngineSel } from './useEngine';

const SHOWN = 8;
type Row = { header: string; from: string; to: string; on: boolean };
type PassStep = { pass: Pass; pos: PedalPos; title: string; say: string; button: string; optional?: boolean };
const PARKED = 'Parked, in neutral, parking brake on. Ignition ON, engine OFF. It only reads; live gauges pause during each step.';
const PEDALS: Record<PedalKind, { /** computers in the order they are tried; one range each, 1100–11FF unless given */ scan: (string | [header: string, from: string, to: string])[]; intro: string; safety: string; /** how the first step starts */ rest: string; again: string; steps: PassStep[] }> = {
  brake: {
    // the engine computer first: only a switch found there can be read while driving (the clutch is there, at 12B6)
    scan: [['7E0', '1100', '12FF'], '740', '745'], rest: 'Foot off the brake', again: 'Take your foot off the brake before the next scan.', safety: PARKED,
    intro: 'Finds the brake pedal switch. ZLink reads every code the car answers with your foot off the brake, then checks only those at each pedal position.',
    steps: [
      { pass: 'down', pos: 'floor', title: 'Hold the brake pedal down', say: 'Press and hold the brake', button: 'CAPTURE PRESSED' },
      { pass: 'again', pos: 'up', title: 'Let go of the brake', say: 'Take your foot off', button: 'CAPTURE RELEASED' },
    ],
  },
  clutch: {
    scan: ['7E0', '745'], rest: 'Foot off the clutch', again: 'Take your foot off the clutch before the next scan.', safety: PARKED,
    intro: 'Finds the clutch pedal switch. ZLink reads every code the car answers with your foot off the clutch, then checks only those at each pedal position. Use it if the CAN Diff Finder stays empty.',
    steps: [
      { pass: 'half', pos: 'half', title: 'Clutch half way · optional', say: 'This finds the upper switch, which times shifts best. Hold the clutch about half way down', button: 'CAPTURE HALF-PRESS', optional: true },
      { pass: 'down', pos: 'floor', title: 'Clutch on the floor', say: 'Hold the clutch all the way down', button: 'CAPTURE FLOOR' },
      { pass: 'again', pos: 'up', title: 'Let go of the clutch', say: 'Take your foot off', button: 'CAPTURE RELEASED' },
    ],
  },
  // starts with the lever ON: the car is only free to roll during one short step, with a foot on the brake
  // The lever's switch is wired to the meter. The Z's meter keeps its codes at 0Exx (OBDb Nissan-Z: 0E01 odometer, 0E25-0E28
  // tires), not at 11xx like the engine. Other Nissans also list a parking brake at the engine computer: 2079 and 222B.
  park: {
    scan: [['743', '0E00', '0EFF'], ['7E0', '2000', '22FF'], ['740', '1100', '12FF'], ['745', '1100', '12FF']], rest: 'Parking brake ON', again: 'Parking brake back ON before the next scan.',
    safety: 'Flat ground, 1st gear, ignition ON, engine OFF. Keep your foot on the brake pedal the whole time: step 2 lowers the parking brake.',
    intro: 'Finds the parking brake switch, so ZLink can show the car as parked. It reads every code with the lever up, then checks only those with it down and up again.',
    steps: [
      { pass: 'down', pos: 'floor', title: 'Lower the parking brake', say: 'Foot firmly on the brake pedal. Lower the lever all the way', button: 'CAPTURE OFF' },
      { pass: 'again', pos: 'up', title: 'Parking brake back on', say: 'Pull the lever back up', button: 'CAPTURE ON' },
    ],
  },
};
/** Where a found switch is saved. The app reads and shows it from there. */
export const SLOT: Record<PedalKind, { key: string; label: string }> = { brake: { key: 'brakeSw', label: 'Brake pedal' }, clutch: { key: 'clutchSw', label: 'Clutch' }, park: { key: 'parkBrake', label: 'Parking brake' } };
/** Further blocks other Nissans use for live status. Whether the RZ34 does is unknown, so they are off until tapped. */
const MORE = ['1200', '1300'];
const blockEnd = (from: string) => from.slice(0, 2) + 'FF';

/** idle: nothing scanned · scan: reading with the pedal up · step: waiting for (or `running`) steps[at] · done */
type Session = {
  at: number; sim: boolean; adapter: string; rows: Row[]; more: string[]; cur: ScanTarget | null; results: ModuleResult[]; hits: ScanHit[];
  phase: 'idle' | 'scan' | 'step' | 'done'; step: number; running: boolean; skipped: boolean; msPerRead: number;
};
const fresh = (pedal: PedalKind): Session => ({
  at: Date.now(), sim: engine.connectKind === 'sim', adapter: engine.state.adapter, more: [], cur: null, results: [], hits: [], phase: 'idle', step: 0, running: false, skipped: false, msPerRead: 70,
  rows: PEDALS[pedal].scan.map((x) => (typeof x === 'string' ? [x, '1100', '11FF'] : x)).map(([header, from, to]) => ({ header, from, to, on: true })),
});
/** Outlives the screen, so leaving the Data tab or a short adapter dropout doesn't lose a scan. */
const kept: Partial<Record<PedalKind, Session>> = {};
let last: PedalKind | null = null;
const keptFor = (p: PedalKind) => { const k = kept[p]; return k && k.sim === (engine.connectKind === 'sim') ? k : null; };
/** The guided scan to come back to, if one was left with results. */
export const openPedalScan = (): PedalKind | null => (last && keptFor(last)?.results.length ? last : null);

const sameTarget = (x: ScanTarget, y: ScanTarget) => x.header === y.header && x.start === y.start && x.end === y.end;
const target = (header: string, from: string, to: string): ScanTarget | null => {
  const hex = /^[0-9A-F]{1,4}$/i, start = parseInt(from, 16), end = parseInt(to, 16);
  return hex.test(from) && hex.test(to) && end >= start && end - start < 4096 ? { header, start, end } : null;
};
/** Everything to scan, one computer after the other. null = a range that isn't one. */
const queue = (s: Session) => s.rows.filter((r) => r.on).flatMap((r) => [target(r.header, r.from, r.to), ...s.more.map((m) => target(r.header, m, blockEnd(m)))]);
/** The next one worth scanning: not done yet, and not at a computer that never said a word. */
const nextIn = (s: Session) => queue(s).find((t) => t && !s.results.some((r) => sameTarget(r, t) || (r.header === t.header && !r.stopped && verdict(r) === 'silent'))) ?? null;
const label = (t: ScanTarget) => `${moduleName(t.header)} · ${didHex(t.start)}–${didHex(t.end)}`;

type Props = { pedal: PedalKind; onBusy: (b: boolean) => void; onHits: (h: ScanHit[]) => void; bound: CustomChannel | undefined; onBind: (c: CustomChannel) => void; onRemove: () => void };
export function PedalScan({ pedal, onBusy, onHits, bound, onBind, onRemove }: Props) {
  const a = useS();
  const sim = engine.connectKind === 'sim', { intro, safety, rest, again, steps } = PEDALS[pedal], slot = SLOT[pedal], nm = PASS_NAMES[pedal];
  const engineOn = useEngineSel((e) => (e.sample?.rpm ?? 0) > 300, 1000);
  const [s, setS] = useState<Session>(() => {
    const k = keptFor(pedal);
    // a scan or pass that was cut off goes back to the step before it
    return k ? { ...k, running: false, phase: k.phase === 'scan' ? (k.results.length ? 'done' : 'idle') : k.phase } : fresh(pedal);
  });
  const [frac, setFrac] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [all, setAll] = useState(false);
  const [boundNow, setBoundNow] = useState<string | null>(null);
  const ref = useRef(s), alive = useRef(true), stop = useRef(false);
  const put = (p: Partial<Session>) => { ref.current = kept[pedal] = { ...ref.current, ...p }; if (alive.current) setS(ref.current); };
  const report = (x: Session) => reportText({ pedal, at: x.at, adapter: x.adapter, build: appVersionLabel(), demo: x.sim, results: x.results, hits: x.hits });
  /** After every scan and step, so a scan that finds nothing can still be looked into later. */
  const save = () => { if (!ref.current.sim && ref.current.results.length) saveScanReport(pedal, report(ref.current)); };
  const simFeet = (pos: PedalPos | null) => { if (pedal === 'park') { engine.simPark(pos !== 'floor'); engine.simPedal(pos && 'up'); } else if (pedal === 'brake') { engine.simBrake(pos === 'floor'); engine.simPedal(pos && 'up'); } else engine.simPedal(pos); };
  const busy = s.phase === 'scan' || s.running;
  useEffect(() => { alive.current = true; last = pedal; return () => { alive.current = false; stop.current = true; simFeet(null); onBusy(false); }; }, []);
  useEffect(() => { onBusy(busy); }, [busy]);
  useEffect(() => { onHits(s.hits); }, [s.hits]);

  const opts = () => ({ demo: sim, stop: () => stop.current, onProgress: (f: number) => { if (alive.current) setFrac(f); } });
  const clear = () => { setMsg(null); setCopied(false); setAll(false); setFrac(0); setBoundNow(null); };
  const say = (e: any) => { if (alive.current) setMsg(e?.message ?? 'Scan failed'); };
  const buzz = () => { if (settings().haptics) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined); };
  const parked = () => {
    if (sim || !((engine.state.sample?.speed ?? 0) > 0)) return true;
    setMsg('Park first: this only runs with the car standing still.');
    return false;
  };

  /** Scan the next range. One with nothing to test hands over to the one after it by itself: the pedal is still up. */
  const scan = async (restart: boolean) => {
    if (!parked()) return;
    if (queue(ref.current).includes(null)) { setMsg('Each range needs two hex codes, at most 4096 apart, e.g. 1100 to 11FF.'); return; }
    clear(); stop.current = false; simFeet('up');
    if (restart) put({ at: Date.now(), adapter: engine.state.adapter, results: [], hits: [] });
    try {
      for (let t = nextIn(ref.current); t; t = nextIn(ref.current)) {
        const now = t, t0 = Date.now();
        put({ phase: 'scan', cur: now, step: 0, skipped: false });
        if (alive.current) setFrac(0);
        const { result, hits } = await engine.pause((elm) => scanModule(elm, now, opts()));
        const reads = result.asked + hits.length * (rounds(hits.length) - 1);
        put({ results: [...ref.current.results, result], hits: [...ref.current.hits.filter((h) => !inTarget(now)(h)), ...hits], ...(reads ? { msPerRead: (Date.now() - t0) / reads } : {}) });
        if (hits.length) { put({ phase: 'step' }); buzz(); return; }
        if (result.stopped) break;
      }
      put({ phase: 'done' });
    } catch (e: any) { say(e); put({ phase: ref.current.results.length ? 'done' : 'idle' }); } finally { save(); }
  };

  const capture = async (st: PassStep) => {
    const cur = ref.current.cur;
    if (!cur || !parked()) return;
    clear(); stop.current = false; put({ running: true }); simFeet(st.pos);
    try {
      const mine = await engine.pause((elm) => capturePass(elm, ref.current.hits.filter(inTarget(cur)), st.pass, opts()));
      if (stop.current) return;
      const done = st.pass === 'again' || (st.pass === 'down' && !mine.some(movedWhenPressed));
      const d = done ? diffPasses(mine) : null;
      put({
        hits: ref.current.hits.map((h) => mine.find((m) => m.header === h.header && m.did === h.did) ?? h),
        results: ref.current.results.map((r) => (sameTarget(r, cur) ? { ...r, test: d && { matches: d.matches.length, background: d.background } } : r)),
        ...(done ? { phase: 'done' as const } : { step: ref.current.step + 1 }),
      });
      buzz();
    } catch (e: any) { say(e); } finally { put({ running: false }); save(); }
  };
  const skipHalf = () => {
    const cur = s.cur!;
    put({ hits: s.hits.map((h) => (inTarget(cur)(h) ? { ...h, half: [] } : h)), step: s.step + 1, skipped: true });
  };

  const copy = async () => {
    const text = report(s);
    try { await Clipboard.setStringAsync(text); setCopied(true); } catch { setMsg('Android refused the copy. Try again.'); }
  };
  const bind = (m: M22Match, formula: string) => {
    onBind({ key: slot.key, name: pedal !== 'clutch' ? slot.label : `Clutch pedal switch${m.at === 'half' ? ' (upper)' : m.at === 'floor' ? ' (lower)' : ''}`, header: m.header, did: m.did, formula, unit: '' });
    setBoundNow(matchKey(m));
  };

  const mine = s.cur ? s.hits.filter(inTarget(s.cur)) : [];
  const tested = s.cur ? s.results.find((r) => sameTarget(r, s.cur!))?.test ?? null : null;
  const matches = s.phase === 'done' && tested ? diffPasses(mine).matches : [];
  const next = s.phase === 'done' ? nextIn(s) : null;
  const moved = mine.filter(movedWhenPressed).length;
  const secs = (n: number) => Math.max(1, Math.round((n * rounds(n) * s.msPerRead) / 1000));
  const setRow = (i: number, p: Partial<Row>) => put({ rows: s.rows.map((r, k) => (k === i ? { ...r, ...p } : r)) });
  const at = s.phase === 'step' ? s.step + 2 : s.phase === 'done' ? 99 : 1;
  const bar = <View style={a.bar}><View style={[a.fill, { width: `${Math.round(frac * 100)}%` }]} /></View>;
  const more = <View style={a.btns}>{MORE.map((m) => {
    const on = s.more.includes(m);
    return <Pressable key={m} style={[a.pick, on && { borderColor: C.accent }]} onPress={() => put({ more: MORE.filter((x) => (x === m ? !on : s.more.includes(x))) })} accessibilityRole="checkbox" accessibilityState={{ checked: on }}><Text style={[a.pickT, on && { color: C.accent }]}>{on ? '✓' : '+'} {m}–{blockEnd(m)}</Text></Pressable>;
  })}</View>;

  return (
    <View style={a.card}>
      <Text style={a.p}>{intro}</Text>
      <Text style={[a.small, { color: C.warn, marginTop: 0 }]}>{safety}{safety === PARKED ? '' : ' It only reads; live gauges pause during each step.'}</Text>
      {engineOn && !sim && <Text style={[a.small, { color: C.warn }]}>The engine is running. Switch it off (ignition on) for a cleaner result.</Text>}
      {sim && <Text style={[a.small, { color: C.accent }]}>Demo Drive: made-up codes and a simulated pedal. Nothing is saved.</Text>}
      {bound && <View style={a.line}><Text style={[a.small, { flex: 1, marginTop: 0 }]}>In use now: {bound.can ? `CAN ${bound.header}` : `Mode 22 ${bound.header}:${didHex(bound.did)}`} · {bound.formula}</Text><Button small kind="ghost" title="REMOVE" onPress={() => { setBoundNow(null); onRemove(); }} /></View>}

      <Step n={1} at={at} title={s.phase === 'scan' && s.cur ? `${rest}. Scanning ${label(s.cur)}` : `${rest}, scan`}>
        {s.phase === 'idle' && <>
          {s.rows.map((r, i) => (
            <View key={r.header} style={[a.row, !r.on && { opacity: 0.5 }]}>
              <Pressable disabled={i === 0} onPress={() => setRow(i, { on: !r.on })} hitSlop={8} style={{ flex: 1 }} accessibilityRole="checkbox" accessibilityState={{ checked: r.on, disabled: i === 0 }}>
                <Text style={a.mod}>{i === 0 ? '' : r.on ? '✓ then ' : '✕ '}{moduleName(r.header)}</Text>
              </Pressable>
              <TextInput value={r.from} onChangeText={(x) => setRow(i, { from: x.toUpperCase() })} style={a.input} autoCapitalize="characters" autoCorrect={false} maxLength={4} accessibilityLabel={`${moduleName(r.header)} first code`} />
              <Text style={{ color: C.dim }}>to</Text>
              <TextInput value={r.to} onChangeText={(x) => setRow(i, { to: x.toUpperCase() })} style={a.input} autoCapitalize="characters" autoCorrect={false} maxLength={4} accessibilityLabel={`${moduleName(r.header)} last code`} />
            </View>
          ))}
          <Text style={a.small}>Later ones are only tried if there is no match before them. More ranges for each computer:</Text>
          {more}
          <View style={a.btns}><Button small title="SCAN" onPress={() => scan(true)} /></View>
        </>}
        {s.phase === 'scan' && <>{bar}<View style={a.btns}><Button small kind="danger" title="STOP" onPress={() => { stop.current = true; }} /></View></>}
      </Step>
      {steps.map((st, i) => {
        const on = s.phase === 'step' && s.step === i, n = st.pass === 'again' ? moved : mine.length;
        const missed = (st.pass === 'half' && s.skipped) || (s.phase === 'done' && (!tested || (st.pass === 'again' && !moved)));
        return (
          <Step key={st.pass} n={i + 2} at={at} title={st.title} skipped={missed}>
            {on && !s.running && <>
              <Text style={a.small}>{i === 0 && s.cur ? `${n} readable ${n === 1 ? 'code' : 'codes'} at ${moduleName(s.cur.header)}. ` : ''}{st.say}, then tap{st.pass === 'again' ? `. Drops what only changed by chance (${n} to check).` : ` and keep holding for about ${secs(n)} s until the phone moves on.`}</Text>
              <View style={a.btns}><Button small title={st.button} onPress={() => capture(st)} />{st.optional && <Button small kind="ghost" title="SKIP" onPress={skipHalf} />}</View>
            </>}
            {on && s.running && <><Text style={a.small}>{st.pass === 'again' ? pedal === 'park' ? 'Lever up…' : 'Foot off…' : pedal === 'park' ? 'Lever down, foot on the brake…' : 'Keep holding…'}</Text>{bar}</>}
          </Step>
        );
      })}
      {msg && <Text style={[a.small, { color: C.warn }]}>{msg}</Text>}

      {s.results.length > 0 && !busy && <View style={{ marginTop: 10 }}>{s.results.map((r) => <Outcome key={label(r)} r={r} />)}</View>}

      {matches.length > 0 && <Text style={[a.title, { marginTop: 10 }]}>{matches.length} followed the {pedal === 'park' ? 'lever' : 'pedal'}, best first</Text>}
      {(all ? matches : matches.slice(0, SHOWN)).map((m, i) => {
        const formula = matchFormula(m, pedal), isBound = boundNow === matchKey(m);
        return (
          <Match key={matchKey(m)} m={m} h={mine.find((h) => h.did === m.did)!} best={i === 0 && m.kind === 'bit' && !m.noisy} nm={nm}>
            {formula && (pedal !== 'park' && NISSAN.test(m.header)
              ? <Text style={a.small}>Can’t be bound: reading this computer while driving would slow rpm and the shift lights. Copy the result instead.</Text>
              : sim ? <Text style={a.small}>Demo: can’t be bound.</Text>
              : isBound ? <BoundCheck pedal={pedal} />
              : <View style={a.btns}><Button small kind={i === 0 ? 'primary' : 'ghost'} title={`${bound ? 'REPLACE' : 'BIND TO'} ${slot.label.toUpperCase()} SLOT`} onPress={() => bind(m, formula)} /></View>)}
          </Match>
        );
      })}
      {matches.length > SHOWN && !all && <Button small kind="ghost" title={`SHOW ALL ${matches.length}`} onPress={() => setAll(true)} style={{ marginTop: 8 }} />}

      {s.phase === 'done' && matches.length === 0 && s.more.length < MORE.length && <><Text style={a.small}>Still looking? Add more ranges:</Text>{more}</>}
      {next && matches.length === 0 && <Text style={a.small}>{again}</Text>}
      {s.results.length > 0 && !busy && <View style={a.btns}>
        {next && matches.length === 0 && <Button small title={`SCAN ${label(next)}`} onPress={() => scan(false)} />}
        <Button small kind={s.phase === 'done' && (!next || matches.length > 0) ? 'primary' : 'ghost'} title={copied ? 'COPIED ✓' : 'COPY RESULT'} onPress={copy} />
        {s.phase === 'done' && mine.length > 0 && <Button small kind="ghost" title="TEST AGAIN" onPress={() => { clear(); put({ phase: 'step', step: 0, skipped: false }); }} />}
        {next && matches.length > 0 && <Button small kind="ghost" title={`ALSO SCAN ${label(next)}`} onPress={() => scan(false)} />}
        <Button small kind="ghost" title="START OVER" onPress={() => { clear(); put({ ...fresh(pedal), rows: s.rows, more: s.more }); }} />
      </View>}
    </View>
  );
}
const matchKey = (m: M22Match) => `${m.header}.${m.did}.${m.byte}.${m.mask}`;

/** After binding: shows what the engine reads. The clutch every round, the brake a few times a second, the parking brake every 5 s. */
function BoundCheck({ pedal }: { pedal: PedalKind }) {
  const a = useS();
  const v = useEngineSel((e) => e.sample?.v[SLOT[pedal].key] ?? null, 100);
  return (
    <View style={[a.line, { marginTop: 8 }]}>
      <Text style={[a.pill, v ? { backgroundColor: C.accent, color: C.bg } : { color: C.accent }]}>{v == null ? '--' : pedal !== 'clutch' ? (v ? 'ON' : 'OFF') : v ? 'IN' : 'OUT'}</Text>
      <Text style={[a.small, { flex: 1, marginTop: 0 }]}>{pedal === 'brake' ? 'Saved as the brake pedal. Coach shows it next to the clutch. Press the brake a few times: if OFF / ON doesn’t follow your foot, remove it and bind the next one.' : pedal === 'park' ? 'Saved as the parking brake. Lower and raise the lever with your foot on the brake pedal; it follows within about 5 s. If it doesn’t, remove it and bind the next one.' : 'Saved as the clutch switch. Press the clutch a few times: if OUT / IN doesn’t follow your foot, remove it and bind the next one.'}</Text>
    </View>
  );
}

function Step({ n, at, title, skipped, children }: { n: number; at: number; title: string; skipped?: boolean; children?: React.ReactNode }) {
  const a = useS();
  const done = at > n && !skipped;
  return (
    <View style={[a.step, at !== n && !done && { opacity: 0.45 }]}>
      <Text style={[a.num, done && { color: C.good }]}>{done ? '✓' : n}</Text>
      <View style={{ flex: 1 }}><Text style={a.title}>{title}</Text>{skipped && at > n ? <Text style={a.small}>Skipped</Text> : children}</View>
    </View>
  );
}

/** What one computer said. Silent, refused and "readable but no match" are three different findings. */
function Outcome({ r }: { r: ModuleResult }) {
  const a = useS();
  const v = verdict(r), refused = Object.keys(r.refused).length > 0;
  const head = v === 'silent' ? (r.stopped ? 'STOPPED' : 'NO REPLY') : r.test?.matches ? 'MATCH' : r.test ? 'NO MATCH' : v === 'refused' ? 'ANSWERED, NOTHING READABLE' : 'READABLE';
  const text = v === 'silent'
    ? `${r.asked} requests, not one answer. This computer is off, missing, or not reachable at the OBD port. Check that the ignition is on.`
    : `${r.asked} codes asked, ${r.readable} readable${refused ? `, refused ${refusedText(r.refused)}` : ''}${r.silent ? `, ${r.silent} without reply` : ''}.${r.answerId != null ? ` Answers on ${r.answerId.toString(16).toUpperCase()}.` : ''}${r.test ? ` ${r.test.matches ? `${r.test.matches} followed` : 'Nothing followed'}${r.test.background ? `, ${r.test.background} changed by themselves` : ''}.` : ''}${r.stopped ? ' Stopped early.' : ''}`;
  return (
    <View style={a.out}>
      <Text style={a.mod}>{label(r)}  <Text style={{ color: v === 'silent' ? C.warn : r.test?.matches ? C.good : C.dim, fontSize: 11 }}>{head}</Text></Text>
      <Text style={[a.small, { marginTop: 2 }]}>{text}</Text>
    </View>
  );
}

function Match({ m, h, best, nm, children }: { m: M22Match; h: ScanHit; best: boolean; nm: { up: string; down: string }; children?: React.ReactNode }) {
  const a = useS();
  const tag = (x: string) => x.toUpperCase().padEnd(5);
  const line = (k: string, b: number[]) => (
    <Text style={a.hex}><Text style={{ color: C.dim }}>{k} </Text>{b.map((x, i) => <Text key={i} style={i === m.byte ? { color: C.accent } : undefined}>{bytesHex([x])} </Text>)}</Text>
  );
  return (
    <View style={[a.cand, best && { borderColor: C.good }]}>
      <View style={{ flex: 1 }}>
        <Text style={a.id}>{m.header}:{didHex(m.did)} · {matchPlace(m)}</Text>
        {line(tag(nm.up), h.up[0])}{h.half.length > 0 && line('HALF ', h.half[0])}{line(tag(nm.down), h.down[0])}{line(tag(nm.up), h.again[0])}
        {m.noisy && <Text style={a.small}>Shares its byte with changing data.</Text>}
        {children}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <Text style={[a.tag, m.kind === 'bit' && { color: C.good, borderColor: C.good }]}>{m.kind === 'bit' ? 'ONE BIT' : m.kind === 'bits' ? 'SEVERAL BITS' : 'LEVEL'}</Text>
        {m.at && <Text style={[a.tag, m.at === 'half' && { color: C.good, borderColor: C.good }]}>{m.at === 'half' ? 'UPPER' : 'LOWER'}</Text>}
      </View>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 6 },
  small: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 6 },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.line, marginTop: 4 },
  num: { color: C.dim, fontFamily: F.head, fontSize: 15, width: 18, textAlign: 'center' },
  title: { color: C.text, fontFamily: F.label, fontSize: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  pick: { borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  pickT: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  pill: { width: 58, textAlign: 'center', fontFamily: F.head, fontSize: 16, lineHeight: 28, borderWidth: 1.5, borderColor: C.accent, borderRadius: 15, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  mod: { color: C.text, fontFamily: F.label, fontSize: 13 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, color: C.text, paddingHorizontal: 10, paddingVertical: 6, fontSize: 14, width: 64, fontVariant: ['tabular-nums'] },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  bar: { height: 6, borderRadius: 3, backgroundColor: C.line, marginTop: 10, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: C.accent },
  out: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line },
  cand: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 10, marginTop: 8 },
  id: { color: C.accent, fontFamily: F.label, fontSize: 14, marginBottom: 2 },
  hex: { color: C.text, fontFamily: F.mono, fontSize: 12, marginTop: 1 },
  tag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, color: C.dim, borderColor: C.line },
}));
